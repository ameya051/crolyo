import { readableTextOn } from "./contrast";

type WidgetConfig = {
  siteId: string;
  name: string;
  primaryColor: string;
  welcomeMessage: string;
  realtime: { url: string; publishableKey: string };
};

type ChatModule = {
  mountChat: (options: {
    shadow: ShadowRoot;
    apiBase: string;
    config: WidgetConfig;
    onClose: () => void;
  }) => void;
};

// Injected at build time (scripts/build-widget.mjs): base URL of the public
// Storage bucket holding {siteId}.json config files. Empty means API only.
declare const __CROLYO_CONFIG_CDN__: string;

const bootScript = document.currentScript instanceof HTMLScriptElement ? document.currentScript : null;

function currentScript(): HTMLScriptElement | null {
  if (bootScript) return bootScript;
  if (document.currentScript instanceof HTMLScriptElement) return document.currentScript;
  const scripts = document.querySelectorAll<HTMLScriptElement>("script[data-site-id]");
  return scripts[scripts.length - 1] ?? null;
}

function renderLauncher(shadow: ShadowRoot, color: string, label: string): HTMLButtonElement {
  const textColor = readableTextOn(color);
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    button { align-items:center; background:${color}; border:0; border-radius:999px; box-shadow:0 1px 2px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.16); color:${textColor}; cursor:pointer; display:flex; height:56px; justify-content:center; padding:0; transition:transform .15s ease,box-shadow .15s ease; width:56px; }
    button:hover { box-shadow:0 1px 2px rgba(0,0,0,.08),0 12px 32px rgba(0,0,0,.2); transform:scale(1.04); }
    button:active { transform:scale(.97); }
    button:focus-visible { outline:2px solid ${color}; outline-offset:3px; }
    svg { height:24px; width:24px; }
    @media (prefers-reduced-motion: reduce) { button { transition:none; } button:hover, button:active { transform:none; } }
  `;
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", `Open chat with ${label}`);
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';
  shadow.append(style, button);
  return button;
}

async function fetchConfig(apiBase: string, siteId: string): Promise<WidgetConfig> {
  if (__CROLYO_CONFIG_CDN__) {
    try {
      const response = await fetch(`${__CROLYO_CONFIG_CDN__}/${encodeURIComponent(siteId)}.json`);
      if (response.ok) return (await response.json()) as WidgetConfig;
    } catch {
      // Fall through to the API.
    }
  }
  const response = await fetch(`${apiBase}/api/widget/config?site_id=${encodeURIComponent(siteId)}`);
  if (!response.ok) throw new Error("Widget configuration request failed");
  return (await response.json()) as WidgetConfig;
}

function whenIdle(callback: () => void) {
  if ("requestIdleCallback" in window) window.requestIdleCallback(callback, { timeout: 3000 });
  else setTimeout(callback, 1500);
}

async function initialize() {
  const script = currentScript();
  const siteId = script?.dataset.siteId;
  if (!script || !siteId) return;

  const apiBase = new URL(script.src).origin;
  let config: WidgetConfig;
  try {
    config = await fetchConfig(apiBase, siteId);
  } catch (error) {
    console.warn("Crolyo chat could not initialize.", error);
    return;
  }

  const host = document.createElement("div");
  host.style.cssText = "bottom:20px;position:fixed;right:20px;z-index:2147483647";
  host.setAttribute("data-crolyo-widget", "");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.append(host);

  // Fetch the chat runtime once the page is idle, so opening the chat doesn't
  // wait on the download. A failed fetch is retried on the next attempt.
  const runtimeUrl = new URL("widget-chat.js", script.src).href;
  let chatModule: Promise<ChatModule> | null = null;
  const loadChat = () => {
    chatModule ??= (import(runtimeUrl) as Promise<ChatModule>).catch((error: unknown) => {
      chatModule = null;
      throw error;
    });
    return chatModule;
  };

  let opening = false;
  let launcher: HTMLButtonElement;
  const showLauncher = () => {
    shadow.replaceChildren();
    launcher = renderLauncher(shadow, config.primaryColor, config.name);
    launcher.addEventListener("click", () => void openChat());
  };
  const openChat = async () => {
    if (opening) return;
    opening = true;
    launcher.disabled = true;
    try {
      const chat = await loadChat();
      launcher.remove();
      chat.mountChat({
        shadow,
        apiBase,
        config,
        onClose: () => {
          opening = false;
          showLauncher();
        },
      });
    } catch (error) {
      opening = false;
      launcher.disabled = false;
      console.warn("Crolyo chat could not open.", error);
    }
  };
  showLauncher();
  whenIdle(() => void loadChat().catch(() => undefined));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void initialize(), { once: true });
} else {
  void initialize();
}
