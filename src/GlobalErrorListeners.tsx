import { useEffect } from "react";
import { useErrorHandler } from "./errorContext";

/** Funnels async/window errors into the global error tab instead of a silent
 *  console failure (unhandled rejections otherwise vanish on mobile). */
export default function GlobalErrorListeners() {
  const { reportError } = useErrorHandler();
  useEffect(() => {
    const onError = (event: ErrorEvent) => reportError(event.error ?? event.message);
    const onRejection = (event: PromiseRejectionEvent) => reportError(event.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [reportError]);
  return null;
}
