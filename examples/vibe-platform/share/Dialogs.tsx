import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import { defaultEnd, details } from "./schedule";
import { descriptions } from "./AppView";
import type { App, Shift, View } from "./model";

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="heading" onCancel={close}>
      <div className="row">
        <h2 id="heading">{title}</h2>
        <button className="square" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Field({
  label,
  name,
  value,
  max = 55,
}: {
  label: string;
  name: string;
  value?: string;
  max?: number;
}) {
  return (
    <label>
      {label}
      <input name={name} defaultValue={value} required maxLength={max} pattern=".*\S.*" />
    </label>
  );
}
export const field = (form: FormData, key: string) => String(form.get(key)).trim();

export function Details({ app, update }: { app: App; update: (next: App) => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const title = field(data, "title");
        if (app.kind === "week") return update({ ...app, title });
        const details = { title, when: field(data, "when"), where: field(data, "where") };
        update(
          app.kind === "signup"
            ? {
                ...app,
                ...details,
                max: Number(data.get("max")),
                cover:
                  data.get("cover") === "field"
                    ? "field"
                    : data.get("cover") === "stripes"
                      ? "stripes"
                      : "pitch",
              }
            : {
                ...app,
                ...details,
                cover:
                  data.get("cover") === "night"
                    ? "night"
                    : data.get("cover") === "flowers"
                      ? "flowers"
                      : "lunch",
              },
        );
      }}
    >
      <Field label="Name" name="title" value={app.title} />
      {app.kind !== "week" && (
        <>
          <Field label="When" name="when" value={app.when} />
          <Field label="Where" name="where" value={app.where} />
        </>
      )}
      {app.kind === "signup" && (
        <label>
          Player limit
          <input name="max" type="number" min="1" max="200" required defaultValue={app.max} />
        </label>
      )}
      {app.kind !== "week" && (
        <fieldset className="covers">
          <legend>Cover design</legend>
          {(app.kind === "signup"
            ? [
                ["pitch", "Soccer field"],
                ["stripes", "Club stripes"],
                ["field", "Tactics"],
              ]
            : [
                ["lunch", "Garden table"],
                ["flowers", "Wildflowers"],
                ["night", "Starlight"],
              ]
          ).map(([id, label], i) => (
            <label key={id}>
              <span className={"swatch " + id} />
              <input
                name="cover"
                type="radio"
                value={id}
                defaultChecked={app.cover ? app.cover === id : i === 0}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      <button className="btn green">Save changes</button>
    </form>
  );
}

export type Appointment = { date: string; old?: Shift | undefined; time?: string | undefined };
export function ShiftForm({ slot, update }: { slot: Appointment; update: (value?: Shift) => void }) {
  const { name, role } = slot.old ? details(slot.old) : { name: "", role: "" };
  const [open, setOpen] = useState<boolean>(!!slot.old?.open);
  const [start, setStart] = useState(slot.old?.time ?? slot.time ?? "09:00");
  const [manualEnd, setEnd] = useState(slot.old ? (slot.old.end ?? "") : undefined);
  const end = manualEnd ?? defaultEnd(start);
  const invalid = !!end && end <= start;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid) return;
        const data = new FormData(e.currentTarget);
        const role = field(data, "role");
        update({
          name: open ? "Open" : field(data, "name"),
          ...(open && { open: true }),
          ...(role && { role }),
          date: field(data, "date"),
          time: start,
          ...(end && { end }),
        });
      }}
    >
      <label className="open-choice">
        <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
        Open for shift requests
      </label>
      {!open && <Field label="Team member" name="name" value={slot.old?.open ? "" : name} />}
      <label>
        Role
        <input name="role" maxLength={55} defaultValue={role} placeholder="e.g. Dinner service" />
      </label>
      <label>
        Date
        <input name="date" type="date" required defaultValue={slot.date} min="2000-01-01" max="2099-12-31" />
      </label>
      <div className="times">
        <label>
          Starts at
          <input name="time" type="time" required value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Ends at
          <input
            name="end"
            type="time"
            value={end}
            aria-invalid={invalid}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      {invalid && <p role="alert">Choose a later end time on the same day or leave it blank.</p>}
      <button className="btn green" disabled={invalid}>
        Save shift
      </button>
      {slot.old && (
        <button type="button" className="btn danger" onClick={() => update()}>
          Delete shift
        </button>
      )}
    </form>
  );
}

interface Manage {
  id: string;
  view: View;
  busy: boolean;
  change: (action: "reset" | "disable") => Promise<boolean>;
}
export function Share({ id, view, change, busy }: Manage) {
  const [confirm, setConfirm] = useState<"reset" | "disable">();
  const [copied, setCopied] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const url = location.origin + "/#s/" + id + "/" + view.link;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("Copied!");
    } catch {
      input.current?.select();
      setCopied("Copy the selected link");
    }
  }
  if (confirm) {
    const reset = confirm === "reset";
    return (
      <>
        <p>
          Everyone using the current link will lose access, including people with the app open.{" "}
          {view.app.kind === "week"
            ? "The schedule stays saved. Pending shift requests will be cleared."
            : "Your responses will stay saved."}
        </p>
        <p>{reset ? "You’ll get a new link to send to your group." : "You can create a new link later."}</p>
        <div className="row">
          <button className="btn light" disabled={busy} onClick={() => setConfirm(undefined)}>
            Cancel
          </button>
          <button
            className="btn caution"
            disabled={busy}
            onClick={async () => {
              if (await change(confirm)) setConfirm(undefined);
            }}
          >
            {reset ? "Reset link" : "Disable link"}
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <p>
        <strong>{view.app.title}</strong> ·{" "}
        {view.link ? descriptions[view.app.kind] : "Sharing is off. The old link no longer works."}
      </p>
      {view.link ? (
        <>
          <label className="note">
            Guest link
            <input readOnly ref={input} value={url} onFocus={(e) => e.target.select()} />
          </label>
          <div className="row wrap share-actions">
            <button className="btn green" onClick={copy}>
              <Icon name="link" />
              {copied || "Copy link"}
            </button>
            <a className="btn light" href={url} target="_blank" rel="noreferrer">
              Open as guest <Icon name="right" />
            </a>
          </div>
          <div className="row controls">
            <button className="link" onClick={() => setConfirm("reset")}>
              Reset link
            </button>
            <button className="link danger" onClick={() => setConfirm("disable")}>
              Disable link
            </button>
          </div>
        </>
      ) : (
        <button className="btn green" disabled={busy} onClick={() => change("reset")}>
          Create new link
        </button>
      )}
      <p className="note">Manage this app in this browser. Clearing site data removes your editing access.</p>
    </>
  );
}
