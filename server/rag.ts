import type { DepartmentId, EmployeeRecord, KnowledgeArtifact } from '../src/shared/types.ts';

export interface RagCandidate {
  id: string;
  title: string;
  content: string;
  departmentId: DepartmentId | 'all';
  sourceLabel: string;
}

export interface RankedRagHit extends RagCandidate {
  score: number;
}

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'to',
  'of',
  'in',
  'for',
  'on',
  'with',
  'is',
  'are',
  'was',
  'were',
  'be',
  'by',
  'at',
  'from',
  'as',
  'that',
  'this',
  'it',
  'we',
  'our',
  'your',
]);

function tokenize(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  const features: string[] = [...words];
  // Character trigrams give resilient fuzzy/semantic matching across morphological forms
  for (const word of words) {
    if (word.length >= 4) {
      for (let i = 0; i <= word.length - 3; i += 1) {
        features.push(`~${word.slice(i, i + 3)}`);
      }
    }
  }
  return features;
}

function buildTermFreq(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) ?? 0) + 1);
  }
  return tf;
}

/**
 * Hybrid BM25/TF-IDF + character-trigram cosine ranker across organizational knowledge & memories.
 */
export function rankSemanticCandidates(
  query: string,
  candidates: RagCandidate[],
  preferredDeptId?: DepartmentId,
  limit = 4
): RankedRagHit[] {
  if (candidates.length === 0) return [];
  const qTokens = tokenize(query);
  if (qTokens.length === 0) {
    return candidates.slice(0, limit).map((c) => ({ ...c, score: 1 }));
  }

  const docCount = candidates.length;
  const docTokenLists = candidates.map((c) => tokenize(`${c.title} ${c.title} ${c.content}`));
  const df = new Map<string, number>();
  for (const tokens of docTokenLists) {
    const uniq = new Set(tokens);
    for (const t of uniq) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }

  const qTf = buildTermFreq(qTokens);
  const idf = (term: string) => Math.log(1 + (docCount + 1) / ((df.get(term) ?? 0) + 1));

  let qNormSq = 0;
  const qVec = new Map<string, number>();
  for (const [term, count] of qTf.entries()) {
    const w = (1 + Math.log(count)) * idf(term);
    qVec.set(term, w);
    qNormSq += w * w;
  }
  const qNorm = Math.sqrt(qNormSq) || 1;

  const scored: RankedRagHit[] = candidates.map((cand, idx) => {
    const dTf = buildTermFreq(docTokenLists[idx]);
    let dot = 0;
    let dNormSq = 0;
    for (const [term, count] of dTf.entries()) {
      const w = (1 + Math.log(count)) * idf(term);
      dNormSq += w * w;
      const qw = qVec.get(term);
      if (qw) dot += w * qw;
    }
    const cosine = dot / ((Math.sqrt(dNormSq) || 1) * qNorm);
    const deptBoost =
      preferredDeptId && (cand.departmentId === preferredDeptId || cand.departmentId === 'all')
        ? 0.08
        : 0;
    return {
      ...cand,
      score: Number((cosine + deptBoost).toFixed(4)),
    };
  });

  return scored
    .filter((s) => s.score > 0.02)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function searchKnowledgeSemantic(
  query: string,
  artifacts: KnowledgeArtifact[],
  preferredDeptId: DepartmentId,
  limit = 4
): RankedRagHit[] {
  const candidates: RagCandidate[] = artifacts.map((k) => ({
    id: k.id,
    title: `${k.title} ${k.tags.join(' ')}`,
    content: k.content,
    departmentId: k.departmentId,
    sourceLabel: k.departmentId === 'all' ? 'Company-Wide' : k.departmentId.toUpperCase(),
  }));
  return rankSemanticCandidates(query, candidates, preferredDeptId, limit);
}

export function searchOrgMemoriesSemantic(
  query: string,
  employees: EmployeeRecord[],
  preferredDeptId: DepartmentId,
  limit = 5
): RankedRagHit[] {
  const candidates: RagCandidate[] = [];
  for (const emp of employees) {
    for (const mem of emp.memory) {
      candidates.push({
        id: mem.id,
        title: `${emp.name} ${emp.role} ${mem.category}`,
        content: mem.summary,
        departmentId: emp.departmentId,
        sourceLabel: `${emp.name} (${emp.departmentId.toUpperCase()})`,
      });
    }
  }
  return rankSemanticCandidates(query, candidates, preferredDeptId, limit);
}
