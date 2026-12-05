import type { PageTerm, PageTone } from '@/components/chrome/pageInfoContent';
import termsData from './terms.json';

interface TermRecord {
  term: string;
  meaning: string;
}

const TERMS = termsData as Record<string, TermRecord>;

export function termHref(id: string): string {
  return `/guides/glossary.html#${encodeURIComponent(id)}`;
}

export function pageTerm(
  id: string,
  options?: { tone?: PageTone; context?: string },
): PageTerm {
  const entry = TERMS[id] ?? {
    term: id
      .split('-')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' '),
    meaning: 'Market metric shown in this view.',
  };
  const meaning = options?.context ? `${entry.meaning} ${options.context}` : entry.meaning;
  return {
    id,
    term: entry.term,
    meaning,
    ...(options?.tone ? { tone: options.tone } : {}),
  };
}