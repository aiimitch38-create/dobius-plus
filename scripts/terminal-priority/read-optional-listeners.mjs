export async function readOptionalListeners(run) {
  try {
    return await run("/usr/sbin/lsof", ["-nP", "-iTCP:8081", "-sTCP:LISTEN", "-Fp"]);
  } catch (error) {
    // lsof uses exit 1 for no matches; actual discovery failures must stay failures.
    if (
      error?.code === 1 &&
      !error.killed &&
      !error.signal &&
      typeof error.stdout === "string" &&
      error.stdout.trim() === "" &&
      typeof error.stderr === "string" &&
      error.stderr.trim() === ""
    ) {
      return "";
    }
    throw error;
  }
}
