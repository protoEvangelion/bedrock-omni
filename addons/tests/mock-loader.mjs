// Redirects "@minecraft/server" to the local mock so the real pack scripts are
// executed by the test runner without any bundling step.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@minecraft/server") {
    return { url: new URL("./mock-server.mjs", import.meta.url).href, shortCircuit: true };
  }
  if (specifier === "@minecraft/server-ui") {
    return { url: new URL("./mock-ui.mjs", import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
