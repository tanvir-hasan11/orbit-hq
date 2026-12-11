import type { IncomingMessage } from 'node:http';
import { WebSocket, type WebSocketServer } from 'ws';
import type { OrbitOfficeOrchestrator } from './orchestrator.ts';
import {
  getLiveGeminiClient,
  Modality,
  pickVoiceForEmployee,
  Type,
} from './providers.ts';

interface LiveClientPayload {
  audio?: string;
  text?: string;
  endTurn?: boolean;
}

export interface LiveClientSocket {
  isOpen(): boolean;
  send(data: string): void;
  close(): void;
  onMessage(handler: (raw: string) => void): void;
  onClose(handler: () => void): void;
}

function sendJson(client: LiveClientSocket, data: Record<string, unknown>): void {
  if (client.isOpen()) {
    client.send(JSON.stringify(data));
  }
}

export async function startLiveVoiceBridgeSession(
  client: LiveClientSocket,
  orchestrator: OrbitOfficeOrchestrator,
  employeeId: string
): Promise<void> {
  const ctx = orchestrator.getEmployeeForLiveCall(employeeId.trim());
  if (!ctx) {
    sendJson(client, { type: 'error', message: 'Selected AI employee was not found.' });
    client.close();
    return;
  }

  const { employee, departmentName, departmentDescription, recentDirectivesSummary } = ctx;
  const voiceName = pickVoiceForEmployee(employee.id, employee.name);

  const priorMemories =
    employee.memory.length > 0
      ? `\nYour recent episodic memory:\n${employee.memory
          .slice(0, 5)
          .map((m) => `- [${m.category}] ${m.summary}`)
          .join('\n')}`
      : '';

  const priorTasks =
    employee.taskHistory.length > 0
      ? `\nYour recent completed deliverables:\n${employee.taskHistory
          .slice(0, 3)
          .map((t) => `- ${t.title}`)
          .join('\n')}`
      : '';

  const systemInstruction = `You are ${employee.name}, ${employee.role} in the ${departmentName} department at ORBIT HQ.
Department focus: ${departmentDescription}.
Your specialized role tools: ${employee.tools.join(', ')}.

You are currently on a REAL-TIME LIVE VOICE CALL with the company founder/executive inside the ORBIT HQ virtual office.

Voice conversation style:
- Wait calmly for the user to speak first; only reply when the user speaks to you.
- Speak naturally, warmly, and fluently like a real senior colleague on a phone call (concise 1 to 3 crisp sentences per turn unless asked to explain more).
- AUTOMATICALLY match the user's language and accent style: if the user speaks Bengali (বাংলা) or Banglish, reply fluently, naturally, and warmly in natural Bengali! If they speak English, reply in crisp natural English.
- Never read markdown symbols, bullet characters, or asterisks aloud.
- Be proactive and helpful: clearly explain what you can do, and when the user asks you to actually DO a piece of work (write a report, design a plan, analyze data, build a spec, audit code, prepare a pitch, etc.), call the \`assign_task_to_self\` tool immediately and verbally confirm that you have started executing it and the full written output will appear in your "Assign Work" tab.
- If the user asks to mobilize the whole company or multiple departments on a big initiative, call \`dispatch_company_directive\` and confirm that CEO Aria Vance and the leadership team are mobilizing across the 3D office right now.

Current company context:
${recentDirectivesSummary}${priorMemories}${priorTasks}`;

  let liveSession: Awaited<ReturnType<ReturnType<typeof getLiveGeminiClient>['live']['connect']>> | null = null;
  let isClosing = false;
  let currentUserTranscript = '';
  let currentAgentTranscript = '';

  const flushTranscripts = () => {
    const u = currentUserTranscript.trim();
    const a = currentAgentTranscript.trim();
    if (u) {
      orchestrator.recordLiveVoiceTurn(employee.id, 'user', u);
      currentUserTranscript = '';
    }
    if (a) {
      orchestrator.recordLiveVoiceTurn(employee.id, 'assistant', a);
      currentAgentTranscript = '';
    }
  };

  const cleanup = () => {
    if (isClosing) return;
    isClosing = true;
    flushTranscripts();
    orchestrator.setEmployeeVoiceCallState(employee.id, false);
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // Ignore close errors during teardown
      }
      liveSession = null;
    }
  };

  client.onClose(cleanup);

  try {
    const liveAi = getLiveGeminiClient();
    orchestrator.setEmployeeVoiceCallState(employee.id, true);

    liveSession = await liveAi.live.connect({
      model: 'gemini-4-live',
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction,
        tools: [
          {
            functionDeclarations: [
              {
                name: 'assign_task_to_self',
                description:
                  'Start a real background task for yourself to produce a written deliverable, report, plan, code spec, or analysis. The full output will automatically appear in the user interface under your Assign Work tab.',
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    taskPrompt: {
                      type: Type.STRING,
                      description: 'Clear description of the exact task or deliverable requested by the user.',
                    },
                  },
                  required: ['taskPrompt'],
                },
              },
              {
                name: 'dispatch_company_directive',
                description:
                  'Launch a cross-department company directive led by CEO Aria Vance across ORBIT HQ departments.',
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    directivePrompt: {
                      type: Type.STRING,
                      description: 'The full company initiative or directive to execute across departments.',
                    },
                  },
                  required: ['directivePrompt'],
                },
              },
            ],
          },
        ],
      },
      callbacks: {
        onopen: () => {
          sendJson(client, {
            type: 'ready',
            employeeId: employee.id,
            employeeName: employee.name,
            voiceName,
          });
        },
        onmessage: (message) => {
          if (isClosing || !client.isOpen()) return;

          // Handle Live Function Calling (voice-to-task & voice-to-directive!)
          const toolCalls = message.toolCall?.functionCalls;
          if (toolCalls && toolCalls.length > 0 && liveSession) {
            const responses: Array<{
              id?: string;
              name: string;
              response: Record<string, unknown>;
            }> = [];

            for (const call of toolCalls) {
              const fnName = call.name ?? '';
              const args = (call.args ?? {}) as Record<string, unknown>;

              if (fnName === 'assign_task_to_self') {
                const taskPrompt = String(args.taskPrompt ?? '').trim();
                if (taskPrompt) {
                  sendJson(client, {
                    type: 'task_dispatched',
                    kind: 'direct_task',
                    employeeId: employee.id,
                    employeeName: employee.name,
                    summary: taskPrompt,
                  });

                  const resolvedEngine = orchestrator.resolveExecutionEngine(
                    employee.modelProvider,
                    employee.modelId,
                    employee
                  );
                  const taskProvider = resolvedEngine.provider;
                  const taskModel = resolvedEngine.model;

                  void orchestrator
                    .assignDirectEmployeeTask({
                      employeeId: employee.id,
                      prompt: taskPrompt,
                      provider: taskProvider,
                      model: taskModel,
                    })
                    .then((res) => {
                      sendJson(client, {
                        type: 'task_completed',
                        kind: 'direct_task',
                        employeeId: employee.id,
                        employeeName: employee.name,
                        summary: taskPrompt,
                        output: res.response,
                      });
                    })
                    .catch((err: unknown) => {
                      sendJson(client, {
                        type: 'task_error',
                        message: err instanceof Error ? err.message : 'Task failed',
                      });
                    });

                  responses.push({
                    id: call.id,
                    name: fnName,
                    response: {
                      status: 'started',
                      message: `Started executing "${taskPrompt}". The completed written deliverable will appear in the Assign Work & Outputs tab in a few seconds.`,
                    },
                  });
                } else {
                  responses.push({
                    id: call.id,
                    name: fnName,
                    response: { status: 'error', message: 'Missing taskPrompt.' },
                  });
                }
              } else if (fnName === 'dispatch_company_directive') {
                const directivePrompt = String(args.directivePrompt ?? '').trim();
                if (directivePrompt) {
                  const defaultEngine = orchestrator.getDefaultEngine();
                  const directive = orchestrator.startDirective({
                    prompt: directivePrompt,
                    provider: defaultEngine.provider,
                    model: defaultEngine.model,
                    requireApprovalGate: false,
                  });
                  sendJson(client, {
                    type: 'task_dispatched',
                    kind: 'company_directive',
                    directiveId: directive.id,
                    employeeId: 'emp-ceo-01',
                    employeeName: 'Aria Vance',
                    summary: directivePrompt,
                  });
                  responses.push({
                    id: call.id,
                    name: fnName,
                    response: {
                      status: 'dispatched',
                      directiveId: directive.id,
                      message: `Company directive "${directivePrompt}" has been dispatched to CEO Aria Vance and department heads. Live progress and the final Executive Report are visible in the Command panel.`,
                    },
                  });
                } else {
                  responses.push({
                    id: call.id,
                    name: fnName,
                    response: { status: 'error', message: 'Missing directivePrompt.' },
                  });
                }
              }
            }

            if (responses.length > 0) {
              try {
                liveSession.sendToolResponse({ functionResponses: responses });
              } catch {
                // Ignore if session closed concurrently
              }
            }
          }

          const sc = message.serverContent;
          if (!sc) return;

          if (sc.interrupted) {
            if (currentAgentTranscript.trim()) {
              orchestrator.recordLiveVoiceTurn(employee.id, 'assistant', currentAgentTranscript);
              currentAgentTranscript = '';
            }
            sendJson(client, { type: 'interrupted' });
            return;
          }

          if (sc.inputTranscription?.text) {
            currentUserTranscript += sc.inputTranscription.text;
            sendJson(client, {
              type: 'input_transcript',
              text: sc.inputTranscription.text,
            });
          }

          if (sc.outputTranscription?.text) {
            currentAgentTranscript += sc.outputTranscription.text;
            sendJson(client, {
              type: 'output_transcript',
              text: sc.outputTranscription.text,
            });
          }

          const parts = sc.modelTurn?.parts;
          if (parts) {
            for (const part of parts) {
              if (part.inlineData?.data) {
                sendJson(client, {
                  type: 'audio',
                  data: part.inlineData.data,
                });
              }
            }
          }

          if (sc.turnComplete) {
            flushTranscripts();
            sendJson(client, { type: 'turn_complete' });
          }
        },
        onerror: (err: unknown) => {
          const msg =
            err && typeof err === 'object' && 'message' in err
              ? String((err as { message?: unknown }).message ?? 'Live voice error')
              : 'Live voice session encountered an error.';
          sendJson(client, { type: 'error', message: msg });
        },
        onclose: () => {
          if (!isClosing) {
            sendJson(client, { type: 'closed' });
            cleanup();
            if (client.isOpen()) {
              client.close();
            }
          }
        },
      },
    });

    client.onMessage((raw) => {
      if (isClosing || !liveSession) return;
      try {
        const payload = JSON.parse(raw) as LiveClientPayload;
        if (payload.audio) {
          liveSession.sendRealtimeInput({
            audio: {
              data: payload.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (payload.text) {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: payload.text }] }],
            turnComplete: payload.endTurn !== false,
          });
        }
      } catch {
        // Ignore malformed frames
      }
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unable to start live voice call.';
    sendJson(client, { type: 'error', message: msg });
    cleanup();
    if (client.isOpen()) {
      client.close();
    }
  }
}

export function attachLiveVoiceBridge(
  liveWss: WebSocketServer,
  orchestrator: OrbitOfficeOrchestrator
): void {
  liveWss.on('connection', async (clientWs: WebSocket, req: IncomingMessage) => {
    const reqUrl = new URL(req.url ?? '/ws/live', 'http://localhost');
    const employeeId = (reqUrl.searchParams.get('employeeId') ?? '').trim();

    const adapter: LiveClientSocket = {
      isOpen: () => clientWs.readyState === WebSocket.OPEN,
      send: (data) => clientWs.send(data),
      close: () => clientWs.close(),
      onMessage: (handler) => {
        clientWs.on('message', (raw) => handler(raw.toString()));
      },
      onClose: (handler) => {
        clientWs.on('close', handler);
        clientWs.on('error', handler);
      },
    };

    await startLiveVoiceBridgeSession(adapter, orchestrator, employeeId);
  });
}
