(() => {
  const byId = (id) => document.getElementById(id);
  const status = byId("runtime-status");
  const title = byId("profile-title");
  const copy = byId("profile-copy");
  const details = byId("profile-details");
  const notice = byId("notice");
  const retry = byId("retry");

  function setFailure(message) {
    status.textContent = "Not connected";
    status.classList.remove("ok");
    title.textContent = "Telegram session unavailable";
    copy.textContent = message;
    details.hidden = true;
    retry.hidden = false;
  }

  function renderProfile(profile) {
    if (!profile || !Number.isSafeInteger(profile.telegramUserId)) {
      setFailure("The endpoint returned an unexpected profile. No client-side identity fallback is used.");
      return;
    }
    status.textContent = "Verified";
    status.classList.add("ok");
    title.textContent = [profile.firstName, profile.lastName].filter(Boolean).join(" ") || "Telegram user";
    copy.textContent = "Telegram Serverless verified this session and returned a minimal profile.";
    const values = [
      ["Telegram ID", String(profile.telegramUserId)],
      ["Username", profile.username ? "@" + profile.username : "Not set"],
      ["Language", profile.languageCode || "Not set"],
      ["Premium", profile.isPremium ? "Enabled" : "Not indicated"]
    ];
    details.replaceChildren(...values.map(([label, value]) => {
      const item = document.createElement("div");
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = value;
      item.append(dt, dd);
      return item;
    }));
    details.hidden = false;
    notice.textContent = "Identity came from the platform-verified Mini App context. This prototype is read-only and does not access balances, wallets, or financial operations.";
    retry.hidden = true;
  }

  function connect() {
    const webApp = window.Telegram && window.Telegram.WebApp;
    if (!webApp) {
      setFailure("Open this page inside the Telegram Mini App to establish a verified session.");
      return;
    }
    if (typeof webApp.ready === "function") webApp.ready();
    if (typeof webApp.expand === "function") webApp.expand();
    if (!webApp.Serverless || typeof webApp.Serverless.call !== "function") {
      setFailure("Telegram Serverless is not available in this app session yet.");
      return;
    }
    status.textContent = "Verifying";
    title.textContent = "Connecting securely…";
    copy.textContent = "Requesting the profile from the Telegram Serverless endpoint.";
    retry.hidden = true;
    webApp.Serverless.call("getTelegramProfile", {}, (error, profile) => {
      if (error) {
        setFailure(error.message || "The profile endpoint could not verify this session.");
        return;
      }
      renderProfile(profile);
    });
  }

  retry.addEventListener("click", connect);
  connect();
})();
