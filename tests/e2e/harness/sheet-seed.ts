// The fake-Library state the screenshot sheet's mixed-state screens are built
// from — ONE definition, shared by `sheet.ts` (the tour) and
// `sheet-review.e2e.ts` (the measurements). It must stay a plain, closure-free
// function: both callers stringify it and evaluate it against the in-page
// fake backend (`Pm.run` / `page.evaluate`), mirroring what the sheet's seed
// always did (backend.ts test controls; the base seed's "Cats" stays).
export async function seedSheetLibrary(b: any): Promise<void> {
  // Dogs: a thumbnail that is Missing (the list's "Thumbnail Missing" badge).
  const dogs = await b.addPack("Dogs", "dogs", 2, "🐶");
  await b.addThumbnail(dogs);
  b.dropThumbnailFile(dogs);
  // Birds: a clean Live pack — no badge at all.
  const birds = await b.addPack("Birds", "birds", 1, "🐦");
  await b.handle("set_pack_status", { packId: birds, status: "live" });
  // Big: the 121-sticker Draft (the over-limit badge), sticker #1 with ten
  // emoji (the Upload list's wrapping row), and a thumbnail (the Upload
  // list's thumbnail row and its note).
  const big = await b.addBigPack("Big", "big", 121);
  b.setEmoji(b.stickerIds(big)[0], "😀".repeat(10));
  await b.addThumbnail(big);
  // Messy: present, Missing, and both emoji issues, with a thumbnail.
  const messy = await b.addPack("Messy", "messy", 4, "😀");
  const ids = b.stickerIds(messy);
  b.setEmoji(ids[1], "");
  b.setEmoji(ids[2], "😀".repeat(21));
  b.setEmoji(ids[3], "🎉🎉");
  b.dropStickerFile(ids[3]);
  await b.addThumbnail(messy);
}
