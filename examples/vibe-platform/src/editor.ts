import { basicSetup } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";

export function createEditor(save: () => void) {
  const lock = new Compartment();
  const unsaved = document.querySelector<HTMLElement>("#unsaved")!;
  let baseline = "";
  const state = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        basicSetup,
        oneDark,
        javascript({ jsx: true, typescript: true }),
        lock.of(EditorState.readOnly.of(true)),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": "File contents", spellcheck: "false" }),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              save();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of(({ docChanged, state }) => {
          if (docChanged) unsaved.hidden = state.doc.toString() === baseline;
        }),
      ],
    });
  const view = new EditorView({ parent: document.querySelector("#editor")!, state: state("") });
  return {
    get text() {
      return view.state.doc.toString();
    },
    get dirty() {
      return !unsaved.hidden;
    },
    setBusy(busy: boolean) {
      view.dispatch({ effects: lock.reconfigure(EditorState.readOnly.of(busy)) });
    },
    open(path: string, text: string) {
      document.querySelector("#path")!.textContent = path.slice(1);
      view.setState(state(text));
      this.saved();
    },
    saved() {
      baseline = this.text;
      unsaved.hidden = true;
    },
  };
}
