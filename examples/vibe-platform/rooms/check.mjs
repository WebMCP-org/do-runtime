// Run against a separate test host. Both tables start with fresh random IDs.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const host = process.env.TABLE_URL || "http://localhost:8792/";
const browser = await chromium.launch();
try {
  const [a, b, other] = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);
  await a.goto(host);
  await a.getByText("Coral’s turn").waitFor();
  assert.match(a.url(), /#[a-f0-9]{32}$/);
  await Promise.all([b.goto(a.url()), other.goto(host)]);
  await b.getByText("Coral’s turn").waitFor();
  await other.getByText("Coral’s turn").waitFor();
  assert.notEqual(other.url(), a.url());
  for (const [player, square] of [
    [a, 1],
    [b, 4],
    [a, 2],
    [b, 5],
    [a, 3],
  ]) {
    const [opponent, color] = player === a ? [b, "Coral"] : [a, "Gold"];
    await player.getByLabel(`Square ${square}, empty`).click();
    await opponent.getByLabel(`Square ${square}, ${color}`).waitFor();
  }
  await b.getByText("Coral wins!").waitFor();
  await a.reload();
  await a.getByText("Coral wins!").waitFor();
  await other.getByText("Coral’s turn").waitFor();
  await b.getByText("New round").click();
  await a.getByText("Coral’s turn").waitFor();
  console.log("PASS  two players, isolated table, persistent winner and shared restart");
} finally {
  await browser.close();
}
