// Keep the callback separate from the editor, preview and authored Agent.
const query = new URLSearchParams(location.search);
history.replaceState(null, "", location.pathname);
const statusLine = document.querySelector("p");
const projectName = sessionStorage.getItem("studio:return");
if (projectName && projectName !== "fern")
  document.querySelector('a[href="/"]').href = "/?project=" + encodeURIComponent(projectName);
async function finish() {
  const project = sessionStorage.getItem("studio:deploy");
  sessionStorage.removeItem("studio:deploy");
  if (!query.get("code") || !project) throw new Error("Deployment cancelled or expired.");
  const response = await fetch("/publish/finish", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: query.get("code"), state: query.get("state"), project }),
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
