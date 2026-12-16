export async function fetchAllRange<T>(
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000
): Promise<T[]> {
  const first = await fetchPage(0, pageSize - 1);
  if (first.error) throw first.error;
  const firstRows = first.data ?? [];
  if (firstRows.length < pageSize) {
    return firstRows;
  }

  const allRows: T[] = [...firstRows];
  let nextOffset = pageSize;
  const concurrency = 4;

  while (true) {
    const offsets = Array.from(
      { length: concurrency },
      (_, idx) => nextOffset + idx * pageSize
    );
    const batchResults = await Promise.all(
      offsets.map((offset) => fetchPage(offset, offset + pageSize - 1))
    );

    let reachedEnd = false;
    for (const res of batchResults) {
      if (res.error) throw res.error;
      const rows = res.data ?? [];
      allRows.push(...rows);
      if (rows.length < pageSize) {
        reachedEnd = true;
        break;
      }
    }

    if (reachedEnd) break;
    nextOffset += concurrency * pageSize;
  }

  return allRows;
}
