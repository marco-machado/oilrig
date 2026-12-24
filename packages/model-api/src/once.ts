/** Runs at the first call only: a host may dispose something twice. */
export function once(run: () => void) {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    run();
  };
}
