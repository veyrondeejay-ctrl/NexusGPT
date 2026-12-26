// A slow remote refresh must not prevent access to already-saved transactions.
export async function latestForExport(refresh, cached, timeout = 1500) {
  let timer;
  try {
    const rows = await Promise.race([
      Promise.resolve().then(refresh),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Sync pending')), timeout); })
    ]);
    return { rows, fresh: true };
  } catch {
    return { rows: cached(), fresh: false };
  } finally { clearTimeout(timer); }
}
