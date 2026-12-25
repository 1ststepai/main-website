/**
 * Two steps per AI app, checked against each vendor's own help page (`help`) on 2026-12-25.
 * `**words**` are names as they appear on screen.
 */
const SIGN_IN = "sign in with the same Google account or email you use for PostPath";

export const AI_GUIDES = [
  {
    id: "claude",
    name: "Claude",
    steps: [
      "In Claude, open **Connectors**, press **+ Add**, and pick **Add custom connector**. Paste the PostPath link, then press **Continue** and **Add**.",
      `Press **Connect**, then ${SIGN_IN}.`,
    ],
    note: "The free Claude plan allows one custom connector. On Team and Enterprise, an Owner adds it first in Organization settings.",
    help: "https://claude.com/docs/connectors/custom/add-unlisted",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    steps: [
      "On chatgpt.com, open **Plugins**, press **+**, and pick **Add custom MCP server**. Name it PostPath, paste the link under **Connection**, and choose **OAuth**.",
      `Tick **I understand and want to continue**, press **Create as a plugin**, then ${SIGN_IN}.`,
    ],
    note: "Your ChatGPT plan or workspace admin decides if you can add custom servers. In the older layout, look under Settings, then Apps, then Create.",
    help: "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
  },
  {
    id: "grok",
    name: "Grok",
    steps: [
      "Open grok.com/connectors, press **New Connector**, and pick **Custom**. Paste the PostPath link.",
      `When Grok asks, ${SIGN_IN}.`,
    ],
    note: "On Business and Enterprise, a team admin adds it first in the xAI console.",
    help: "https://docs.grok.com/grok/connectors",
  },
  {
    id: "cursor",
    name: "Cursor",
    steps: [
      "Press **Add to Cursor** below and confirm in Cursor. To do it by hand, open **Customize**, then **MCPs**, and paste the PostPath link.",
      `When Cursor asks, ${SIGN_IN}.`,
    ],
    note: "",
    help: "https://cursor.com/docs/mcp",
  },
  {
    id: "gemini",
    name: "Gemini",
    steps: [
      "On a computer, open gemini.google.com, then **Settings**, **Connected Apps**, **Custom apps**, and **Add a custom app**. Paste the PostPath link and press **Next**.",
      `When Gemini asks, ${SIGN_IN}.`,
    ],
    note: "Google offers this to adults in the US with a personal Google Account, in English, with Gemini history turned on.",
    help: "https://support.google.com/gemini/answer/17209137",
  },
];

export const AI_APP_NAMES = "Claude, ChatGPT, Grok, Cursor, or Gemini";

export const plainStep = (step) => step.replaceAll("**", "");

export function cursorInstallLink(mcpUrl) {
  const config = Buffer.from(JSON.stringify({ url: mcpUrl })).toString("base64");
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=postpath&config=${encodeURIComponent(config)}`;
}
