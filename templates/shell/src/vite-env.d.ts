/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FEATURE_NAME: string;
  readonly VITE_APP_ID: string;
  readonly VITE_REMOTE_A_URL: string;
  readonly VITE_REMOTE_B_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "remote_a/Widget" {
  import type { ComponentType } from "react";
  const Widget: ComponentType;
  export default Widget;
}

declare module "remote_b/Widget" {
  import type { ComponentType } from "react";
  const Widget: ComponentType;
  export default Widget;
}
