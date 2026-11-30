/** Active benchmark snapshot; swap the JSON file and this import to publish a new run. */
import benchmark from './benchmark-v1.14.0.json'

export default benchmark

/** Row count in English prose: 1100000 -> "1.1M", 100000 -> "100K". */
export const rowsEn = (n: number): string =>
  n >= 1e6 ? `${Number((n / 1e6).toFixed(1))}M` : `${Number((n / 1e3).toFixed(0))}K`

/** Row count in Japanese prose: 1100000 -> "110万". */
export const rowsJa = (n: number): string => `${(n / 1e4).toLocaleString('ja-JP')}万`

/** MygramDB match count the run recorded for a consistency query. */
export const consistencyCount = (query: string): number | undefined =>
  benchmark.consistency.find((c) => c.query === query)?.mygramdbCount
