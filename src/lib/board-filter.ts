// The pipeline board's employee / department filter, remembered for this tab so the open ticket's
// «same stage» list shows the same tickets as the board.
const KEY = "pipeline-board-filter";
export type BoardFilter = { ownerAgentId?: string; departmentId?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toBoardFilter(raw: { ownerAgentId?: string | null; departmentId?: string | null }): BoardFilter {
  const out: BoardFilter = {};
  if (raw.ownerAgentId && UUID.test(raw.ownerAgentId)) out.ownerAgentId = raw.ownerAgentId;
  if (raw.departmentId && UUID.test(raw.departmentId)) out.departmentId = raw.departmentId;
  return out;
}

export function saveBoardFilter(raw: { ownerAgentId?: string | null; departmentId?: string | null }) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(toBoardFilter(raw)));
  } catch {
    /* storage can be unavailable */
  }
}

export function readBoardFilter(): BoardFilter {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? toBoardFilter(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}
