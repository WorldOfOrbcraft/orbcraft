import type { GraphNode } from "../src/graph";

export type Tech = GraphNode & {
  key: string;
  english: string;
  category: string;
  area: string;
  tier: number;
  cost: number | string;
  sourceFile: string;
  rare: boolean;
  repeatable: boolean;
  swaps: string[];
  unlocks?: { kind: string; key: string; label: string }[];
};
export type Edge = [number, number, number];
export type Row = [string, string, string, number | null, number, number, number[]?];
export type Catalogue = {
  roots: number;
  count: number;
  pages: [string, string][];
  release: string;
};
export type Technology = { nodes: Tech[]; edges: Edge[]; revision: string };
const files = new Map<string, Promise<unknown>>();
const dataRoot = (import.meta.env.VITE_GRAPH_DATA_BASE_URL ?? import.meta.env.BASE_URL + "graph-data").replace(/\/$/, "");
export function file<T>(name: string): Promise<T> {
  if (!files.has(name))
    files.set(
      name,
      fetch(dataRoot + "/" + name + ".json")
        .then((response) => {
          if (!response.ok)
            throw Error("HTTP " + response.status + " · " + name);
          return response.json();
        })
        .catch((error) => {
          files.delete(name);
          throw error;
        }),
    );
  return files.get(name) as Promise<T>;
}
export async function row(id: number) {
  const block = await file<Row[]>("nodes/" + Math.floor(id / 512));
  return block[id % 512];
}
export async function preloadAncestors(id: number) {
  const block = await file<Row[]>("nodes/" + Math.floor(id / 512));
  for (let offset = id % 512; offset >= 0; offset--) {
    const shards = block[offset][6];
    if (shards) {
      await Promise.all(shards.map(page => file<Row[]>("nodes/" + page)));
      return;
    }
  }
}
export async function searchCatalogue(
  query: string,
  pages: Catalogue["pages"],
) {
  const hits: [string, number][] = [];
  let lo = 0,
    hi = pages.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pages[mid][1] < query) lo = mid + 1;
    else hi = mid;
  }
  for (
    let p = lo;
    p < pages.length && pages[p][0] <= query + "\uffff" && hits.length < 12;
    p++
  ) {
    const batch = await file<[string, number][]>("search/" + p);
    hits.push(
      ...batch
        .filter(([name]) => name.startsWith(query))
        .slice(0, 12 - hits.length),
    );
  }
  return hits;
}
