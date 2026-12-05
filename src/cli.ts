#!/usr/bin/env node
import process from "node:process";
import { runCli } from "./cli/run.ts";

const controller = new AbortController();
process.once("SIGINT", () => controller.abort());

process.exitCode = await runCli(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  stdin: process.stdin,
  signal: controller.signal,
});
