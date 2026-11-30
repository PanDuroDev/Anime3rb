export type RequestState<T> =
  | { status: "loading" }
  | { status: "success"; data: T }
  | { status: "error"; message: string };

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * Runs one request at a time from the UI's point of view.
 * Only the most recently started request may publish a terminal state.
 */
export function createLatestRequest<T>() {
  let latestRequestId = 0;

  return {
    run(
      load: () => Promise<T>,
      publish: (state: RequestState<T>) => void
    ): Promise<void> {
      const requestId = ++latestRequestId;
      publish({ status: "loading" });

      return Promise.resolve()
        .then(load)
        .then(
          (data) => {
            if (requestId === latestRequestId) {
              publish({ status: "success", data });
            }
          },
          (reason: unknown) => {
            if (requestId === latestRequestId) {
              publish({ status: "error", message: errorMessage(reason) });
            }
          }
        );
    },

    cancel(): void {
      latestRequestId += 1;
    },
  };
}
