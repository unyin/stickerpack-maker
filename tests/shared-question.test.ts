// One question at a time (SPM-115, SPEC §6; owner 2026-12-09): the sharing
// behind the Editor's Unsaved changes question (src/shared/shared-question.ts).
// No DOM is needed to test it — what the helper shares is a promise, so a
// question answered by hand shows who joins whom. The real question, and the
// joined close and quit, are tests/e2e/quit-guard.e2e.ts's.
import { expect, test } from "bun:test";
import { sharedQuestion } from "../src/shared/shared-question";

/** A question answered by hand: `ask()` opens one, `answer(value)` closes it. */
function question(): { ask: () => Promise<boolean>; answer: (value: boolean) => void; asked: () => number } {
  let asked = 0;
  let settle: ((value: boolean) => void) | null = null;
  const ask = sharedQuestion(() => {
    asked += 1;
    return new Promise<boolean>((resolve) => {
      settle = resolve;
    });
  });
  const answer = (value: boolean): void => {
    const resolve = settle;
    settle = null;
    resolve?.(value);
  };
  return { ask, answer, asked: () => asked };
}

test("a second asker joins the open question instead of asking again", async () => {
  const q = question();
  const editor = q.ask(); // Close, opening another image, the Pack Manager's open
  const quit = q.ask(); // a close or quit held under that same question
  expect(q.asked(), "one question, not two").toBe(1);
  expect(quit, "the same promise").toBe(editor);
  q.answer(true);
  expect(await editor).toBe(true);
  expect(await quit).toBe(true);
});

test("the one answer answers every asker: keep editing keeps them all out", async () => {
  const q = question();
  const editor = q.ask();
  const quit = q.ask();
  q.answer(false);
  expect(await editor).toBe(false);
  expect(await quit).toBe(false);
});

test("the next question after one is answered asks afresh", async () => {
  const q = question();
  const first = q.ask();
  q.answer(true);
  expect(await first).toBe(true);
  const second = q.ask();
  expect(q.asked()).toBe(2);
  expect(second).not.toBe(first);
  q.answer(false);
  expect(await second).toBe(false);
});

test("a question that fails frees the slot, so the next ask is a new one", async () => {
  let asked = 0;
  const ask = sharedQuestion((): Promise<boolean> => {
    asked += 1;
    return Promise.reject(new Error("no dialog to show"));
  });
  await expect(ask()).rejects.toThrow("no dialog to show");
  await expect(ask()).rejects.toThrow("no dialog to show");
  expect(asked, "the failure did not leave a dead promise in the slot").toBe(2);
});
