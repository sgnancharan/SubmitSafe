export interface ReplacementDocumentRow {
  id: string;
  original_filename: string;
  processing_status: string;
  uploaded_at: string;
  is_active?: boolean | null;
  replaced_by_document_id?: string | null;
  replaced_at?: string | null;
}

export interface ReplacementEdge {
  oldDocumentId: string;
  oldFilename: string;
  newDocumentId: string;
  newFilename: string | null;
  newDocumentStatus: string | null;
  replacedAt: string | null;
  missingTarget: boolean;
}

export interface ReplacementChain {
  originalDocumentId: string;
  activeDocumentId: string | null;
  activeDocumentStatus: string | null;
  links: ReplacementEdge[];
  hasCycle: boolean;
  hasMissingTarget: boolean;
}

export interface ReplacementHistorySummary {
  chains: ReplacementChain[];
  activeDocuments: ReplacementDocumentRow[];
  replacedDocuments: ReplacementDocumentRow[];
  hasCyclesDetected: boolean;
}

/**
 * Reconstructs non-destructive document replacement lineages safely from
 * persisted `public.documents` rows.
 * - Handles missing targets (deleted or inaccessible replacement IDs).
 * - Breaks circular chains safely using a visited set (never loops infinitely).
 * - Preserves chronological order from original document -> active document.
 */
export function reconstructReplacementChains(
  documents: readonly ReplacementDocumentRow[],
): ReplacementHistorySummary {
  const byId = new Map<string, ReplacementDocumentRow>();
  const referencedAsReplacement = new Set<string>();

  for (const doc of documents) {
    byId.set(doc.id, doc);
    if (doc.replaced_by_document_id) {
      referencedAsReplacement.add(doc.replaced_by_document_id);
    }
  }

  const activeDocuments = documents.filter((d) => d.is_active !== false);
  const replacedDocuments = documents.filter((d) => d.is_active === false);

  // Heads are replaced documents that are NOT themselves a replacement target
  // (plus any cycle members not yet visited).
  const visitedGlobally = new Set<string>();
  const chains: ReplacementChain[] = [];
  let hasCyclesDetected = false;

  const buildChainFrom = (head: ReplacementDocumentRow) => {
    const visitedLocal = new Set<string>();
    const links: ReplacementEdge[] = [];
    let current: ReplacementDocumentRow | undefined = head;
    let hasCycle = false;
    let hasMissingTarget = false;
    let activeDocumentId: string | null = null;
    let activeDocumentStatus: string | null = null;

    while (current) {
      if (visitedLocal.has(current.id)) {
        hasCycle = true;
        hasCyclesDetected = true;
        break;
      }
      visitedLocal.add(current.id);
      visitedGlobally.add(current.id);

      const nextId = current.replaced_by_document_id;
      if (!nextId) {
        if (current.is_active !== false) {
          activeDocumentId = current.id;
          activeDocumentStatus = current.processing_status;
        }
        break;
      }

      if (nextId === current.id) {
        hasCycle = true;
        hasCyclesDetected = true;
        links.push({
          oldDocumentId: current.id,
          oldFilename: current.original_filename,
          newDocumentId: nextId,
          newFilename: current.original_filename,
          newDocumentStatus: current.processing_status,
          replacedAt: current.replaced_at ?? null,
          missingTarget: false,
        });
        break;
      }

      const nextDoc = byId.get(nextId);
      if (!nextDoc) {
        hasMissingTarget = true;
        links.push({
          oldDocumentId: current.id,
          oldFilename: current.original_filename,
          newDocumentId: nextId,
          newFilename: null,
          newDocumentStatus: null,
          replacedAt: current.replaced_at ?? null,
          missingTarget: true,
        });
        break;
      }

      links.push({
        oldDocumentId: current.id,
        oldFilename: current.original_filename,
        newDocumentId: nextDoc.id,
        newFilename: nextDoc.original_filename,
        newDocumentStatus: nextDoc.processing_status,
        replacedAt: current.replaced_at ?? null,
        missingTarget: false,
      });

      current = nextDoc;
    }

    if (links.length > 0) {
      chains.push({
        originalDocumentId: head.id,
        activeDocumentId,
        activeDocumentStatus,
        links,
        hasCycle,
        hasMissingTarget,
      });
    }
  };

  // Start from root replaced documents first.
  for (const doc of documents) {
    if (doc.replaced_by_document_id && !referencedAsReplacement.has(doc.id)) {
      buildChainFrom(doc);
    }
  }

  // Catch pure cycles with no non-referenced root.
  for (const doc of documents) {
    if (doc.replaced_by_document_id && !visitedGlobally.has(doc.id)) {
      buildChainFrom(doc);
    }
  }

  return {
    chains,
    activeDocuments,
    replacedDocuments,
    hasCyclesDetected,
  };
}
