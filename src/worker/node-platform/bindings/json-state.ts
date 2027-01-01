import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

async function readJsonFile<T>(
  filePath: string,
  fallback: T,
): Promise<T> {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJsonFile(
  filePath: string,
  value: unknown,
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/**
 * The state of one local binding in one JSON file.
 *
 * Every caller gets the same object, also while the file is still being read.
 * Saves run one after another and each writes the state of that moment, so an
 * earlier state never ends up on top of a later one.
 */
export function createJsonState<T>(
  filePath: string,
  initial: T,
  parse: (stored: unknown) => T = (stored) => stored as T,
): { load(): Promise<T>; save(): Promise<void> } {
  let state: Promise<T> | undefined;
  let saved: Promise<void> = Promise.resolve();

  const load = () =>
    state ??= readJsonFile<unknown>(filePath, initial).then(parse).catch((error) => {
      state = undefined; // The next caller reads again.
      throw error;
    });
  return {
    load,
    save() {
      const save = saved.then(async () => writeJsonFile(filePath, await load()));
      saved = save.catch(() => undefined);
      return save;
    },
  };
}
