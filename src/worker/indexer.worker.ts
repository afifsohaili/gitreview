import { handleRequest, type FileIndex, type IndexRequest, type IndexResponse } from "./indexer"

type WorkerScope = {
  onmessage: ((event: MessageEvent<IndexRequest>) => void) | null
  postMessage: (message: IndexResponse) => void
  WorkerGlobalScope?: unknown
}

const scope = globalThis as unknown as WorkerScope
const bunWorker = typeof Bun !== "undefined" && Bun.isMainThread === false
const browserWorker = typeof scope.WorkerGlobalScope !== "undefined"

if ((bunWorker || browserWorker) && typeof scope.postMessage === "function") {
  let index: FileIndex | null = null
  scope.onmessage = (event) => {
    const outcome = handleRequest(index, event.data)
    index = outcome.index
    scope.postMessage(outcome.response)
  }
}
