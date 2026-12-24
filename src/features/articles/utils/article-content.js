const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BLOCK_ID_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "image",
  "table",
  "horizontalRule",
  "faqSection",
]);

function createId() {
  return globalThis.crypto.randomUUID();
}

function createTextContent(text) {
  return text ? [{ type: "text", text }] : [];
}

function convertLegacyBlock(block) {
  const id = block.id || createId();

  if (block.type === "paragraph") {
    return {
      type: "paragraph",
      attrs: { id },
      content: createTextContent(block.text || ""),
    };
  }

  if (block.type === "heading") {
    return {
      type: "heading",
      attrs: {
        id,
        level: block.level === "h3" ? 3 : 2,
      },
      content: createTextContent(block.text || ""),
    };
  }

  if (block.type === "quote") {
    return {
      type: "blockquote",
      attrs: { id },
      content: [
        {
          type: "paragraph",
          content: createTextContent(block.text || ""),
        },
      ],
    };
  }

  if (block.type === "list") {
    return {
      type: block.style === "number" ? "orderedList" : "bulletList",
      attrs: { id },
      content: (block.items || []).map((item) => ({
        type: "listItem",
        content: [
          {
            type: "paragraph",
            content: createTextContent(item),
          },
        ],
      })),
    };
  }

  return {
    ...block,
    attrs: {
      ...(block.attrs || {}),
      id: block.attrs?.id || id,
    },
  };
}

export function normalizeArticleContent(content) {
  const blocks = Array.isArray(content?.content) ? content.content : [];
  const usedIds = new Set();

  function normalizeNode(node) {
    if (!node || typeof node !== "object") return node;

    const normalized = { ...node };

    if (BLOCK_ID_TYPES.has(normalized.type)) {
      let id = normalized.attrs?.id ?? normalized.id;

      if (typeof id !== "string" || !UUID_PATTERN.test(id) || usedIds.has(id)) {
        id = createId();

        while (usedIds.has(id)) {
          id = createId();
        }
      }

      usedIds.add(id);

      normalized.attrs = {
        ...(normalized.attrs || {}),
        id,
      };
    } else if (normalized.attrs) {
      normalized.attrs = { ...normalized.attrs };
    }

    if (Array.isArray(normalized.content)) {
      normalized.content = normalized.content.map(normalizeNode);
    }

    delete normalized.id;

    return normalized;
  }

  const normalizedBlocks = blocks.map((block) => {
    const isLegacyBlock =
      (block.type === "paragraph" && typeof block.text === "string") ||
      (block.type === "heading" && typeof block.text === "string") ||
      (block.type === "quote" && typeof block.text === "string") ||
      (block.type === "list" && Array.isArray(block.items));

    const normalized = isLegacyBlock ? convertLegacyBlock(block) : block;

    return normalizeNode(normalized);
  });

  return {
    type: "doc",
    version: 2,
    content: normalizedBlocks,
  };
}

export function stripEditorOnlyAttributes(document) {
  const copy = JSON.parse(JSON.stringify(document));

  function clean(node) {
    if (!node || typeof node !== "object") return;

    if (node.attrs) {
      delete node.attrs.previewUrl;
    }

    if (Array.isArray(node.content)) {
      node.content.forEach(clean);
    }
  }

  clean(copy);

  return copy;
}

export function getArticleWordCount(document) {
  const words = [];

  function visit(node) {
    if (!node || typeof node !== "object") return;

    if (typeof node.text === "string") {
      words.push(node.text);
    }

    if (node.type === "faqSection" && Array.isArray(node.attrs?.items)) {
      node.attrs.items.forEach((item) => {
        words.push(item.question || "");
        words.push(item.answer || "");
      });
    }

    if (Array.isArray(node.content)) {
      node.content.forEach(visit);
    }
  }

  visit(document);

  const text = words.join(" ").trim();

  return text ? text.split(/\s+/).length : 0;
}
