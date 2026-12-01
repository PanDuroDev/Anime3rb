import { useEffect, useState } from "react";
import {
  readPersonalLibrary,
  subscribePersonalLibrary,
  type PersonalLibraryState,
} from "./personal-library";

/** React adapter for the framework-independent local personal-library store. */
export function usePersonalLibrary(): PersonalLibraryState {
  const [library, setLibrary] = useState(readPersonalLibrary);
  useEffect(() => subscribePersonalLibrary(() => {
    setLibrary(readPersonalLibrary());
  }), []);
  return library;
}
