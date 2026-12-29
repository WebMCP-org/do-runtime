// Keep the callback separate from the editor, preview and authored Agent.
const query = new URLSearchParams(location.search);
history.replaceState(null, "", location.pathname);
const statusLine = document.querySelector("p");
const projectName = sessionStorage.getItem("studio:return");
if (projectName)
  document.querySelector('a[href="/"]').href = "/?project=" + encodeURIComponent(projectName);
async function finish() {
  const key = "studio:deploy";
  const path = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  if (!path) throw new Error("Deployment cancelled or expired.");
  const cache = await caches.open(key);
  const staged = await cache.match(path);
  await cache.delete(path);
  if (!query.get("code") || !staged) throw new Error("Deployment cancelled or expired.");
  const body = await staged.formData();
  body.set("code", query.get("code"));
  body.set("state", query.get("state"));
  const response = await fetch("/publish/finish", {
    method: "POST",
    body,
  });
  const result = await response.json();
  if (result.revoked === false) {
    const warning = document.createElement("p");
    warning.textContent =
      "Could not confirm token revocation. Revoke DO Studio in Cloudflare → My Profile → Connected Applications.";
    statusLine.after(warning);
  }
  if (!response.ok) throw new Error(result.error);
  const link = document.querySelector("#app");
  link.href = link.textContent = result.url;
  link.hidden = false;
  statusLine.textContent = "Your Worker is deployed. Its new address may take a moment to resolve.";
}
finish().catch((error) => {
  statusLine.textContent = error instanceof SyntaxError ? "Could not complete deployment." : error.message;
});
