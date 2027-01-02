// A phone with a weak signal can lose a file on the way. again(get) asks for it again after the WAITS, and then gives up.
// With `keep`, for a file that the walk can do without for a while, it goes on asking every KEEP ms until the file is there.
// A file that is not on the server (an error with `gone`, or with a response of 400 to 499) is not asked for again.
const WAITS = [500, 1500, 4000], KEEP = 10000; // ms
const gone = e => e.gone || (e.response && e.response.status >= 400 && e.response.status < 500 && e.response.status !== 429);
export async function again(get, keep = false) {
  for (let n = 0; ; n++) {
    try {
      return await get();
    } catch (e) {
      if (gone(e) || (!keep && n >= WAITS.length)) throw e;
      await new Promise(done => setTimeout(done, WAITS[n] ?? KEEP));
    }
  }
}
