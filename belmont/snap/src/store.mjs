// The photos, kept in this browser on this phone and nowhere else. `cards` holds what is known of each photo, with a
// small picture, and `files` the photo itself, so the list never loads the large files.
let opened;
const db = () => (opened ||= new Promise((resolve, reject) => {
  const r = indexedDB.open("belmont-photos", 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore("cards", {keyPath: "id"});
    r.result.createObjectStore("files");
  };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}));

async function run(mode, work) {
  const t = (await db()).transaction(["cards", "files"], mode), r = work(t.objectStore("cards"), t.objectStore("files"));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(r?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const cards = () => run("readonly", c => c.getAll());
export const file = id => run("readonly", (c, f) => f.get(id));
export const save = (card, bytes) => run("readwrite", (c, f) => {
  f.put(bytes, card.id);
  c.put(card);
});
export const update = list => run("readwrite", c => list.forEach(card => c.put(card)));
export const remove = ids => run("readwrite", (c, f) => ids.forEach(id => {
  c.delete(id);
  f.delete(id);
}));
