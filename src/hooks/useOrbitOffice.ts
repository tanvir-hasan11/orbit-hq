import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase.ts';
import {
  deleteMemoryFromFirestore,
  deleteWorkflowFromFirestore,
  loadCloudHistorySummary,
  persistApprovalToFirestore,
  persistDirectiveToFirestore,
  persistMemoryToFirestore,
  persistUsageToFirestore,
  persistWorkflowToFirestore,
  type SavedCloudHistory,
} from '../lib/firestoreSync.ts';
import type {
  AgentMemoryEntry,
  AgentSpeechBubble,
  AnySecretSlotId,
  CustomApiFormat,
  CustomSecretSlotId,
  DepartmentId,
  DirectiveScope,
  EmployeeChatMessage,
  ExecutiveRole,
  GovernancePolicy,
  KnowledgeArtifact,
  ModelProviderId,
  OfficeStateSnapshot,
  ProviderCapability,
  ScheduleCadence,
  ScheduledWorkflow,
  SecretSlotStatus,
  ServerWsMessage,
} from '../shared/types.ts';

async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const token = await currentUser.getIdToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    } catch {
      // Proceed without bearer if token retrieval fails
    }
  }
  return fetch(input, { ...init, headers });
}

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting';

export function useOrbitOffice() {
  const [snapshot, setSnapshot] = useState<OfficeStateSnapshot | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudHistory, setCloudHistory] = useState<SavedCloudHistory | null>(null);
  const [speechBubbles, setSpeechBubbles] = useState<AgentSpeechBubble[]>([]);
  const [streamingChatMap, setStreamingChatMap] = useState<
    Record<string, { messageId: string; text: string }>
  >({});

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const syncedUsageIds = useRef<Set<string>>(new Set());
  const syncedMemoryIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setCloudHistory(null);
      return;
    }
    loadCloudHistorySummary()
      .then((summary) => setCloudHistory(summary))
      .catch((err) => {
        console.error('Could not load saved workspace history:', err);
      });
  }, [authReady, user]);

  useEffect(() => {
    if (!authReady) return;
    let disposed = false;

    const fetchFallbackSnapshot = async () => {
      try {
        const res = await apiFetch('/api/office/state');
        if (res.ok) {
          const data = (await res.json()) as OfficeStateSnapshot;
          if (!disposed) setSnapshot(data);
        }
      } catch {
        // Retry via WS
      }
    };

    const connect = async () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let tokenParam = '';
      if (auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          if (token) tokenParam = `?token=${encodeURIComponent(token)}`;
        } catch {
          // Ignore token retrieval failure
        }
      }
      if (disposed) return;
      const wsUrl = `${protocol}//${window.location.host}/ws${tokenParam}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        setConnectionState('connected');
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as ServerWsMessage;
          switch (msg.type) {
            case 'office:snapshot':
              setSnapshot(msg.payload);
              break;
            case 'agent:updated':
              setSnapshot((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  employees: prev.employees.map((e) =>
                    e.id === msg.payload.id ? msg.payload : e
                  ),
                };
              });
              if (auth.currentUser?.emailVerified && Array.isArray(msg.payload.memory)) {
                for (const mem of msg.payload.memory) {
                  if (!syncedMemoryIds.current.has(mem.id)) {
                    syncedMemoryIds.current.add(mem.id);
                    void persistMemoryToFirestore(mem).catch(() => {});
                  }
                }
              }
              break;
            case 'agent:chat_delta':
              setStreamingChatMap((prev) => {
                const empId = msg.payload.employeeId;
                if (msg.payload.done) {
                  if (!prev[empId]) return prev;
                  const next = { ...prev };
                  delete next[empId];
                  return next;
                }
                const existing = prev[empId];
                const nextText =
                  existing && existing.messageId === msg.payload.messageId
                    ? existing.text + msg.payload.delta
                    : msg.payload.delta;
                return {
                  ...prev,
                  [empId]: { messageId: msg.payload.messageId, text: nextText },
                };
              });
              break;
            case 'agent:chat':
              setStreamingChatMap((prev) => {
                if (!prev[msg.payload.employeeId]) return prev;
                const next = { ...prev };
                delete next[msg.payload.employeeId];
                return next;
              });
              setSnapshot((prev) => {
                if (!prev) return prev;
                const empId = msg.payload.employeeId;
                const current = prev.agentChats?.[empId] ?? [];
                if (current.some((m) => m.id === msg.payload.id)) return prev;
                return {
                  ...prev,
                  agentChats: {
                    ...(prev.agentChats ?? {}),
                    [empId]: [...current, msg.payload].slice(-40),
                  },
                };
              });
              break;
            case 'agent:chat_cleared':
              setStreamingChatMap((prev) => {
                if (!prev[msg.payload.employeeId]) return prev;
                const next = { ...prev };
                delete next[msg.payload.employeeId];
                return next;
              });
              setSnapshot((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  agentChats: {
                    ...(prev.agentChats ?? {}),
                    [msg.payload.employeeId]: [],
                  },
                };
              });
              break;
            case 'agent:speech':
              setSpeechBubbles((prev) => {
                const now = Date.now();
                const fresh = prev.filter(
                  (b) => now - b.createdAt < 9_000 && b.employeeId !== msg.payload.employeeId
                );
                return [...fresh, msg.payload].slice(-12);
              });
              break;
            case 'directive:synth_delta':
              if (!msg.payload.done && msg.payload.delta) {
                setSnapshot((prev) => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    directives: prev.directives.map((d) =>
                      d.id === msg.payload.directiveId
                        ? { ...d, finalSynthesis: (d.finalSynthesis || '') + msg.payload.delta }
                        : d
                    ),
                  };
                });
              }
              break;
            case 'directive:updated':
              setSnapshot((prev) => {
                if (!prev) return prev;
                const exists = prev.directives.some((d) => d.id === msg.payload.id);
                return {
                  ...prev,
                  directives: exists
                    ? prev.directives.map((d) => (d.id === msg.payload.id ? msg.payload : d))
                    : [msg.payload, ...prev.directives],
                };
              });
              if (
                auth.currentUser?.emailVerified &&
                (msg.payload.status === 'completed' ||
                  msg.payload.status === 'awaiting_approval' ||
                  msg.payload.status === 'rejected' ||
                  msg.payload.status === 'failed')
              ) {
                void persistDirectiveToFirestore(msg.payload).catch(() => {});
              }
              break;
            case 'approval:updated':
              setSnapshot((prev) => {
                if (!prev) return prev;
                const exists = prev.approvals.some((a) => a.id === msg.payload.id);
                return {
                  ...prev,
                  approvals: exists
                    ? prev.approvals.map((a) => (a.id === msg.payload.id ? msg.payload : a))
                    : [msg.payload, ...prev.approvals],
                };
              });
              if (auth.currentUser?.emailVerified) {
                void persistApprovalToFirestore(msg.payload).catch(() => {});
              }
              break;
            case 'meeting:updated':
              setSnapshot((prev) => {
                if (!prev) return prev;
                const exists = prev.meetings.some((m) => m.id === msg.payload.id);
                return {
                  ...prev,
                  meetings: exists
                    ? prev.meetings.map((m) => (m.id === msg.payload.id ? msg.payload : m))
                    : [msg.payload, ...prev.meetings],
                };
              });
              break;
            case 'usage:recorded':
              setSnapshot((prev) => {
                if (!prev) return prev;
                if (prev.usageLedger.some((u) => u.id === msg.payload.id)) return prev;
                return {
                  ...prev,
                  usageLedger: [msg.payload, ...prev.usageLedger].slice(0, 200),
                };
              });
              if (auth.currentUser?.emailVerified && !syncedUsageIds.current.has(msg.payload.id)) {
                syncedUsageIds.current.add(msg.payload.id);
                void persistUsageToFirestore(msg.payload).catch(() => {});
              }
              break;
            case 'tool:executed':
              setSnapshot((prev) => {
                if (!prev) return prev;
                if (prev.toolExecutions.some((t) => t.id === msg.payload.id)) return prev;
                return {
                  ...prev,
                  toolExecutions: [msg.payload, ...prev.toolExecutions].slice(0, 120),
                };
              });
              break;
            case 'workflow:updated':
              setSnapshot((prev) => {
                if (!prev) return prev;
                const exists = prev.workflows.some((w) => w.id === msg.payload.id);
                return {
                  ...prev,
                  workflows: exists
                    ? prev.workflows.map((w) => (w.id === msg.payload.id ? msg.payload : w))
                    : [msg.payload, ...prev.workflows],
                };
              });
              break;
            case 'workflow:deleted':
              setSnapshot((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  workflows: prev.workflows.filter((w) => w.id !== msg.payload.id),
                };
              });
              break;
            case 'governance:updated':
              setSnapshot((prev) => (prev ? { ...prev, governance: msg.payload } : prev));
              break;
            case 'providers:updated':
              setSnapshot((prev) =>
                prev
                  ? {
                      ...prev,
                      providers: msg.payload.providers,
                      secretSlots: msg.payload.secretSlots,
                    }
                  : prev
              );
              break;
            case 'executives:updated':
              setSnapshot((prev) => (prev ? { ...prev, executiveMembers: msg.payload } : prev));
              break;
            case 'knowledge:updated':
              setSnapshot((prev) => (prev ? { ...prev, knowledgeArtifacts: msg.payload } : prev));
              break;
            case 'presence:updated':
              setSnapshot((prev) =>
                prev ? { ...prev, connectedViewers: msg.payload.connectedViewers } : prev
              );
              break;
            case 'activity:event':
              setSnapshot((prev) => {
                if (!prev) return prev;
                if (prev.activityFeed.some((e) => e.id === msg.payload.id)) return prev;
                return {
                  ...prev,
                  activityFeed: [msg.payload, ...prev.activityFeed].slice(0, 140),
                };
              });
              break;
            case 'delegation:link':
              setSnapshot((prev) => {
                if (!prev) return prev;
                const fresh = prev.delegationLinks.filter((l) => Date.now() - l.createdAt < 35_000);
                return {
                  ...prev,
                  delegationLinks: [...fresh, msg.payload].slice(-24),
                };
              });
              break;
            case 'error:notice':
              setErrorBanner(msg.payload.message);
              break;
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setConnectionState('reconnecting');
        reconnectTimerRef.current = window.setTimeout(() => {
          void connect();
        }, 2000);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    void fetchFallbackSnapshot();
    void connect();

    // Expire finished speech bubbles and 3D delegation arcs cleanly even when WS is quiet
    const expiryTimer = window.setInterval(() => {
      const now = Date.now();
      setSpeechBubbles((prev) => {
        if (prev.length === 0) return prev;
        const fresh = prev.filter((b) => now - b.createdAt < 8_500);
        return fresh.length === prev.length ? prev : fresh;
      });
      setSnapshot((prev) => {
        if (!prev || prev.delegationLinks.length === 0) return prev;
        const freshLinks = prev.delegationLinks.filter((l) => now - l.createdAt < 20_000);
        return freshLinks.length === prev.delegationLinks.length
          ? prev
          : { ...prev, delegationLinks: freshLinks };
      });
    }, 1000);

    return () => {
      disposed = true;
      window.clearInterval(expiryTimer);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [authReady, user?.uid]);

  const signInWithGoogle = useCallback(async () => {
    try {
      setErrorBanner(null);
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirErr: unknown) {
          setErrorBanner(
            redirErr instanceof Error ? redirErr.message : 'Google redirect sign-in failed.'
          );
          return;
        }
      }
      if (code === 'auth/unauthorized-domain') {
        setErrorBanner(
          `Google Sign-In needs "${window.location.hostname}" added in Firebase Console → Authentication → Settings → Authorized domains. Preview workspace & API Keys already work without signing in!`
        );
        return;
      }
      setErrorBanner(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }, []);

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
      setCloudHistory(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Sign-out failed.');
    }
  }, []);

  const issueDirective = useCallback(
    async (params: {
      prompt: string;
      provider: ModelProviderId;
      model: string;
      requireApprovalGate: boolean;
      scope?: DirectiveScope;
      targetDepartments?: DepartmentId[];
    }) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/directives', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = (await res.json()) as { directive?: unknown; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to launch directive.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.directive;
    },
    []
  );

  const cancelDirective = useCallback(async (directiveId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/directives/${encodeURIComponent(directiveId)}/cancel`, {
      method: 'POST',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to cancel directive.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const retryDirective = useCallback(async (directiveId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/directives/${encodeURIComponent(directiveId)}/retry`, {
      method: 'POST',
    });
    const json = (await res.json()) as { directive?: unknown; error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to retry directive.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    return json.directive;
  }, []);

  const retryDirectiveSubtask = useCallback(async (directiveId: string, subtaskId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(
      `/api/directives/${encodeURIComponent(directiveId)}/subtasks/${encodeURIComponent(subtaskId)}/retry`,
      { method: 'POST' }
    );
    const json = (await res.json()) as { directive?: unknown; error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to retry department task.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    return json.directive;
  }, []);

  const conveneMeeting = useCallback(
    async (params: {
      title: string;
      agenda: string;
      location: 'conference_room' | DepartmentId;
      participantIds: string[];
      rounds: 1 | 2;
      mode?: 'autonomous' | 'interactive';
      provider: ModelProviderId;
      model: string;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/meetings/convene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = (await res.json()) as { meeting?: unknown; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to convene meeting.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.meeting;
    },
    []
  );

  const sendMeetingMessage = useCallback(
    async (params: {
      meetingId: string;
      message: string;
      targetEmployeeIds?: string[];
      replyMode?: 'all' | 'relevant';
      provider?: ModelProviderId;
      model?: string;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/meetings/${encodeURIComponent(params.meetingId)}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: params.message,
          targetEmployeeIds: params.targetEmployeeIds,
          replyMode: params.replyMode,
          provider: params.provider,
          model: params.model,
        }),
      });
      const json = (await res.json()) as {
        meeting?: unknown;
        replies?: Array<{
          employeeId: string;
          employeeName: string;
          role: string;
          message: string;
          timestamp: string;
        }>;
        error?: string;
      };
      if (!res.ok) {
        const msg = json.error || 'Failed to send meeting message.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json;
    },
    []
  );

  const concludeMeeting = useCallback(
    async (params: { meetingId: string; provider?: ModelProviderId; model?: string }) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/meetings/${encodeURIComponent(params.meetingId)}/conclude`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: params.provider, model: params.model }),
      });
      const json = (await res.json()) as { meeting?: unknown; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to conclude meeting.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.meeting;
    },
    []
  );

  const submitApprovalDecision = useCallback(
    async (approvalId: string, decision: 'approved' | 'rejected', note: string) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/approvals/${encodeURIComponent(approvalId)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to submit approval decision.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const assignDirectTask = useCallback(
    async (params: {
      employeeId: string;
      prompt: string;
      provider: ModelProviderId;
      model: string;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/employees/${encodeURIComponent(params.employeeId)}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: params.prompt,
          provider: params.provider,
          model: params.model,
        }),
      });
      const json = (await res.json()) as { response?: string; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to assign direct task.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.response ?? '';
    },
    []
  );

  const sendAgentChat = useCallback(
    async (params: {
      employeeId: string;
      message: string;
      provider: ModelProviderId;
      model: string;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/employees/${encodeURIComponent(params.employeeId)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: params.message,
          provider: params.provider,
          model: params.model,
        }),
      });
      const json = (await res.json()) as {
        replyMessage?: EmployeeChatMessage;
        error?: string;
      };
      if (!res.ok) {
        const msg = json.error || 'Failed to send message to AI employee.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.replyMessage ?? null;
    },
    []
  );

  const clearAgentChat = useCallback(async (employeeId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/employees/${encodeURIComponent(employeeId)}/chat`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to clear conversation.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const speakAgentText = useCallback(async (employeeId: string, text: string) => {
    const res = await apiFetch(`/api/employees/${encodeURIComponent(employeeId)}/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const json = (await res.json()) as {
      audioBase64?: string;
      mimeType?: string;
      voiceName?: string;
      error?: string;
    };
    if (!res.ok || !json.audioBase64) {
      throw new Error(json.error || 'Voice playback unavailable.');
    }
    return {
      audioBase64: json.audioBase64,
      mimeType: json.mimeType ?? 'audio/wav',
      voiceName: json.voiceName ?? 'Kore',
    };
  }, []);

  const updateEmployeeConfig = useCallback(
    async (employeeId: string, provider: ModelProviderId, modelId: string) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/employees/${encodeURIComponent(employeeId)}/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, modelId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to update employee model.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const saveEmployeeMemory = useCallback(
    async (
      employeeId: string,
      summary: string,
      category: AgentMemoryEntry['category'] = 'instruction'
    ) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/employees/${encodeURIComponent(employeeId)}/memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, category }),
      });
      const json = (await res.json()) as {
        memory?: {
          id: string;
          employeeId: string;
          directiveId: string;
          summary: string;
          category: AgentMemoryEntry['category'];
          createdAt: string;
        };
        error?: string;
      };
      if (!res.ok) {
        const msg = json.error || 'Failed to save memory.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      if (json.memory && auth.currentUser?.emailVerified) {
        syncedMemoryIds.current.add(json.memory.id);
        void persistMemoryToFirestore(json.memory).catch(() => {});
      }
    },
    []
  );

  const deleteEmployeeMemory = useCallback(async (employeeId: string, memoryId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(
      `/api/employees/${encodeURIComponent(employeeId)}/memory/${encodeURIComponent(memoryId)}`,
      { method: 'DELETE' }
    );
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to delete memory.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    if (auth.currentUser?.emailVerified) {
      void deleteMemoryFromFirestore(memoryId).catch(() => {});
    }
  }, []);

  const createWorkflow = useCallback(
    async (params: {
      name: string;
      prompt: string;
      cadence: ScheduleCadence;
      provider: ModelProviderId;
      model: string;
      requireApprovalGate: boolean;
      followUpMeeting?: boolean;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = (await res.json()) as { workflow?: ScheduledWorkflow; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to create workflow.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      if (json.workflow && auth.currentUser?.emailVerified) {
        void persistWorkflowToFirestore(json.workflow).catch(() => {});
      }
      return json.workflow;
    },
    []
  );

  const toggleWorkflow = useCallback(async (workflowId: string, enabled: boolean) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/workflows/${encodeURIComponent(workflowId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    const json = (await res.json()) as { workflow?: ScheduledWorkflow; error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to toggle workflow.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    if (json.workflow && auth.currentUser?.emailVerified) {
      void persistWorkflowToFirestore(json.workflow).catch(() => {});
    }
  }, []);

  const runWorkflowNow = useCallback(async (workflowId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/workflows/${encodeURIComponent(workflowId)}/run`, {
      method: 'POST',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to run workflow.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const deleteWorkflow = useCallback(async (workflowId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/workflows/${encodeURIComponent(workflowId)}`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to delete workflow.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    if (auth.currentUser?.emailVerified) {
      void deleteWorkflowFromFirestore(workflowId).catch(() => {});
    }
  }, []);

  const createKnowledgeArtifact = useCallback(
    async (params: {
      title: string;
      content: string;
      departmentId: DepartmentId | 'all';
      tags?: string[];
    }) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = (await res.json()) as { artifact?: KnowledgeArtifact; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to save knowledge document.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.artifact;
    },
    []
  );

  const deleteKnowledgeArtifact = useCallback(async (id: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/knowledge/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to remove knowledge document.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const updateGovernance = useCallback(async (patch: Partial<GovernancePolicy>) => {
    setErrorBanner(null);
    const res = await apiFetch('/api/governance/policy', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to update governance policy.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const addExecutiveMember = useCallback(
    async (name: string, email: string, role: ExecutiveRole) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/governance/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, role }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to add executive member.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const removeExecutiveMember = useCallback(async (memberId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/governance/members/${encodeURIComponent(memberId)}`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to remove executive member.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const saveCustomProvider = useCallback(
    async (params: {
      id?: string;
      name: string;
      baseUrl: string;
      apiFormat: CustomApiFormat;
      authEnvVar: CustomSecretSlotId;
      authHeaderName?: 'Authorization' | 'x-api-key' | 'api-key';
      authScheme?: 'Bearer' | 'raw';
      models: string[];
      inputPer1MUsd?: number;
      outputPer1MUsd?: number;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/providers/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = (await res.json()) as {
        provider?: unknown;
        error?: string;
      };
      if (!res.ok) {
        const msg = json.error || 'Failed to save custom API provider.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.provider;
    },
    []
  );

  const deleteCustomProvider = useCallback(async (providerId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/providers/custom/${encodeURIComponent(providerId)}`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      const msg = json.error || 'Failed to remove custom API provider.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
  }, []);

  const testCustomProvider = useCallback(async (providerId: string) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/providers/custom/${encodeURIComponent(providerId)}/test`, {
      method: 'POST',
    });
    const json = (await res.json()) as {
      ok?: boolean;
      latencyMs?: number;
      model?: string;
      sampleReply?: string;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      const msg = json.error || 'Connection test failed.';
      throw new Error(msg);
    }
    return {
      latencyMs: json.latencyMs ?? 0,
      model: json.model ?? '',
      sampleReply: json.sampleReply ?? 'Connected',
    };
  }, []);

  const applyProviderToWorkspace = useCallback(
    async (params: {
      provider: ModelProviderId;
      model: string;
      specialistModel?: string;
      scope: 'all' | DepartmentId;
    }) => {
      setErrorBanner(null);
      const res = await apiFetch('/api/providers/apply-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const json = (await res.json()) as {
        updatedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        const msg = json.error || 'Failed to apply provider across workspace.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.updatedCount ?? 0;
    },
    []
  );

  const addProviderModels = useCallback(
    async (providerId: ModelProviderId, models: string[]) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/providers/${encodeURIComponent(providerId)}/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ models }),
      });
      const json = (await res.json()) as { added?: string[]; error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to add model ID.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
      return json.added ?? [];
    },
    []
  );

  const removeProviderModel = useCallback(
    async (providerId: ModelProviderId, model: string) => {
      setErrorBanner(null);
      const res = await apiFetch(`/api/providers/${encodeURIComponent(providerId)}/models`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        const msg = json.error || 'Failed to remove model ID.';
        setErrorBanner(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const fetchProviderModels = useCallback(async (providerId: ModelProviderId) => {
    const res = await apiFetch(`/api/providers/${encodeURIComponent(providerId)}/fetch-models`, {
      method: 'POST',
    });
    const json = (await res.json()) as { models?: string[]; error?: string };
    if (!res.ok) {
      throw new Error(json.error || 'Unable to load models from provider.');
    }
    return json.models ?? [];
  }, []);

  const saveSecretSlot = useCallback(async (slot: AnySecretSlotId, value: string) => {
    setErrorBanner(null);
    const res = await apiFetch('/api/secrets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot, value }),
    });
    const json = (await res.json()) as {
      providers?: ProviderCapability[];
      secretSlots?: SecretSlotStatus[];
      governance?: GovernancePolicy;
      error?: string;
    };
    if (!res.ok) {
      const msg = json.error || 'Failed to save API key.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    if (json.providers && json.secretSlots) {
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              providers: json.providers!,
              secretSlots: json.secretSlots!,
              governance: json.governance ?? prev.governance,
            }
          : prev
      );
    }
  }, []);

  const deleteSecretSlot = useCallback(async (slot: AnySecretSlotId) => {
    setErrorBanner(null);
    const res = await apiFetch(`/api/secrets/${encodeURIComponent(slot)}`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as {
      providers?: ProviderCapability[];
      secretSlots?: SecretSlotStatus[];
      error?: string;
    };
    if (!res.ok) {
      const msg = json.error || 'Failed to remove API key.';
      setErrorBanner(msg);
      throw new Error(msg);
    }
    if (json.providers && json.secretSlots) {
      setSnapshot((prev) =>
        prev ? { ...prev, providers: json.providers!, secretSlots: json.secretSlots! } : prev
      );
    }
  }, []);

  return {
    snapshot,
    speechBubbles,
    streamingChatMap,
    connectionState,
    errorBanner,
    clearError: () => setErrorBanner(null),
    user,
    authReady,
    cloudHistory,
    signInWithGoogle,
    signOutUser,
    issueDirective,
    cancelDirective,
    retryDirective,
    retryDirectiveSubtask,
    conveneMeeting,
    sendMeetingMessage,
    concludeMeeting,
    submitApprovalDecision,
    assignDirectTask,
    sendAgentChat,
    clearAgentChat,
    speakAgentText,
    updateEmployeeConfig,
    saveEmployeeMemory,
    deleteEmployeeMemory,
    createWorkflow,
    toggleWorkflow,
    runWorkflowNow,
    deleteWorkflow,
    createKnowledgeArtifact,
    deleteKnowledgeArtifact,
    updateGovernance,
    addExecutiveMember,
    removeExecutiveMember,
    saveCustomProvider,
    deleteCustomProvider,
    testCustomProvider,
    applyProviderToWorkspace,
    addProviderModels,
    removeProviderModel,
    fetchProviderModels,
    saveSecretSlot,
    deleteSecretSlot,
  };
}
