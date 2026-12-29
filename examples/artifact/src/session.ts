import type { Project } from "./contract.ts";
import { RpcSession, WebSocketTransport, type RpcTransportWithCustomEncoding } from "capnweb";
import { encode, decode } from "@msgpack/msgpack";

// Cap'n Web handles stream flow control. Keep byte arrays binary on both hops.
export function session(socket: WebSocket, project?: Project) {
  const wire = new WebSocketTransport<ArrayBuffer>(socket);
  const transport: RpcTransportWithCustomEncoding = {
    encodingLevel: "jsonCompatibleWithBytes",
    send(message) {
      if (socket.readyState >= WebSocket.CLOSING) throw Error("Artifact disconnected");
      const bytes = encode(message);
      wire.send(bytes.slice().buffer);
      return bytes.byteLength;
    },
    async receive() {
      const frame = await wire.receive();
      if (!(frame instanceof ArrayBuffer)) throw Error("Expected binary frame");
      return decode(frame, { maxArrayLength: 65536, maxMapLength: 65536 });
    },
    abort: (reason) => wire.abort(reason),
  };
  return new RpcSession<Project>(transport, project);
}
