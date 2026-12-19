import { execute, type Invocation } from "./terminal";

self.onmessage = async (event: MessageEvent<Invocation>) => {
  try {
    self.postMessage(await execute(event.data));
  } catch (error) {
    self.postMessage({ exitCode: 1, stderr: String(error), stdout: "", changes: {} });
  }
};
