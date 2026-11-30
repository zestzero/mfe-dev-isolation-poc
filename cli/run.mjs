#!/usr/bin/env node
import { register } from "tsx/esm/api";

register();
await import(new URL("./mfe.tsx", import.meta.url).href);
