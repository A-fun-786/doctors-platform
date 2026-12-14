import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = process.cwd();

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function loadTsModule(relPath, mocks = {}) {
  const src = readSource(relPath);
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id in mocks) return mocks[id];
    if (id === "react" || id === "react/jsx-runtime") {
      return id === "react"
        ? React
        : {
            jsx: (type, props, key) => {
              const { children, ...rest } = props || {};
              const nextProps = key !== undefined ? { ...rest, key } : rest;
              return React.createElement(type, nextProps, children);
            },
            jsxs: (type, props, key) => {
              const { children, ...rest } = props || {};
              const nextProps = key !== undefined ? { ...rest, key } : rest;
              return React.createElement(
                type,
                nextProps,
                ...(Array.isArray(children) ? children : [children])
              );
            },
            Fragment: React.Fragment,
          };
    }
    throw new Error(`Unexpected import "${id}" in ${relPath}`);
  };

  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

const LinkMock = ({ href, children, ...props }) =>
  React.createElement("a", { href, ...props }, children);

const IconStub = ({ className = "" }) =>
  React.createElement("svg", { className, "aria-hidden": "true" });

function makeBrandMock(name = "Apex Health") {
  return {
    BRAND_CONFIG: {
      name,
      description: `${name} clinic management platform.`,
      backToHome: `Back to ${name} Home`,
      copyright: () => `© 2026 ${name} Platform. All rights reserved.`,
      formatMetaTitle: (pageTitle) => `${pageTitle} - ${name}`,
    },
  };
}

// ---------------------------------------------------------------------------
// SUITE 1: Footer.tsx — Dark Theme, Links, White-Label & Responsiveness
// ---------------------------------------------------------------------------
{
  const FooterModule = loadTsModule("components/landing/Footer.tsx", {
    "next/link": LinkMock,
    "@/components/brand/BrandLogo": ({ className = "", variant }) =>
      React.createElement(
        "div",
        { "data-testid": "brand-logo", "data-variant": variant, className },
        "Apex Health"
      ),
    "@/config/brand.config": makeBrandMock("Apex Health"),
  });

  const Footer = FooterModule.default;
  assert.equal(typeof Footer, "function", "Footer default export must be a React component");

  const footerHtml = renderToStaticMarkup(React.createElement(Footer));

  assert.equal(
    footerHtml.includes("bg-slate-900"),
    true,
    "Footer must use dark-mode bg-slate-900 styling"
  );
  assert.equal(
    footerHtml.includes('data-variant="dark"'),
    true,
    "Footer must render BrandLogo with dark variant"
  );
  assert.equal(
    footerHtml.includes("Apex Health"),
    true,
    "Footer must bind BRAND_CONFIG dynamically (white-label maintainability)"
  );
  assert.equal(
    footerHtml.includes("Our Doctors"),
    false,
    "Footer must not include Our Doctors in Quick Links"
  );
  assert.equal(
    footerHtml.includes("grid-cols-1 md:grid-cols-12") &&
      footerHtml.includes("flex-col sm:flex-row"),
    true,
    "Footer must maintain responsive layout classes for mobile, tablet, and desktop"
  );

  assert.equal(
    footerHtml.includes('href="/contact"') || footerHtml.includes(">Contact<"),
    false,
    "Footer must not include Contact link in bottom bar"
  );

  for (const expectedText of [
    "Quick Links",
    "Home",
    "Features",
    "How It Works",
    "Testimonials",
    "FAQ",
    "Clinic Portals",
    "Clinic Registration",
    "Clinic Login",
    "Terms",
    "Privacy and Policy",
  ]) {
    assert.equal(
      footerHtml.includes(expectedText),
      true,
      `Rendered Footer HTML must include "${expectedText}"`
    );
  }

  for (const expectedHref of [
    'href="/"',
    'href="/#features"',
    'href="/#how-it-works"',
    'href="/#testimonials"',
    'href="/#faq"',
    'href="/register"',
    'href="/login"',
    'href="/terms"',
    'href="/privacy"',
  ]) {
    assert.equal(
      footerHtml.includes(expectedHref),
      true,
      `Rendered Footer HTML must include ${expectedHref}`
    );
  }
}

// ---------------------------------------------------------------------------
// SUITE 2: ContactForm.tsx — Centered Logo, Ergonomics, Logging & Guards
// ---------------------------------------------------------------------------
{
  const contactSrc = readSource("components/landing/ContactForm.tsx");
  assert.equal(
    /\bconsole\.(log|warn|error)\b/.test(contactSrc),
    false,
    "ContactForm must use structured @/lib/logger instead of console.*"
  );
  assert.equal(
    contactSrc.includes("if (submitting) return;"),
    true,
    "ContactForm must guard against duplicate form submissions"
  );
  assert.equal(
    contactSrc.includes("AbortController"),
    true,
    "ContactForm must use AbortController timeout on fetch"
  );

  const ContactFormModule = loadTsModule("components/landing/ContactForm.tsx", {
    "next/link": LinkMock,
    "lucide-react": {
      ArrowLeft: IconStub,
      Building2: IconStub,
      CheckCircle2: IconStub,
      Loader2: IconStub,
      Mail: IconStub,
      Send: IconStub,
      User: IconStub,
    },
    "@/components/brand/BrandLogo": ({ className = "" }) =>
      React.createElement("div", { "data-testid": "contact-brand-logo", className }, "Apex Health"),
    "@/config/brand.config": makeBrandMock("Apex Health"),
    "@/lib/logger": {
      logger: { error: () => {}, warn: () => {}, info: () => {} },
    },
  });

  const ContactForm = ContactFormModule.default;
  const contactHtml = renderToStaticMarkup(React.createElement(ContactForm));

  assert.equal(
    contactHtml.includes('data-testid="contact-brand-logo"'),
    true,
    "ContactForm must render BrandLogo with brand name"
  );
  assert.equal(
    contactHtml.includes("items-center text-center"),
    true,
    "ContactForm must center the logo and brand name"
  );
  assert.equal(
    contactHtml.includes("Apex Health"),
    true,
    "ContactForm must bind BRAND_CONFIG.name dynamically"
  );
  assert.equal(
    contactHtml.includes("Send Message"),
    true,
    "ContactForm must include a Send Message submit button"
  );
  assert.equal(
    contactHtml.includes("Back to Home") && contactHtml.includes('href="/"'),
    true,
    "ContactForm must include a Back to Home link to /"
  );
  assert.equal(
    contactHtml.includes("Subject"),
    false,
    "ContactForm must not include the removed Subject field"
  );
}

// ---------------------------------------------------------------------------
// SUITE 3: POST /api/contact — Validation, Edge Cases, Security & Scalability
// ---------------------------------------------------------------------------
async function runApiTests() {
  const prevTrustedProxy = process.env.TRUSTED_PROXY_COUNT;
  process.env.TRUSTED_PROXY_COUNT = "1";
  try {
  const routeMod = loadTsModule("app/api/contact/route.ts", {
    "@/lib/logger": {
      logger: { error: () => {}, warn: () => {}, info: () => {} },
    },
    "next/server": {
      NextRequest: class {},
      NextResponse: {
        json: (data, init = {}) => ({
          status: init.status ?? 200,
          body: data,
        }),
      },
    },
  });

  const { POST } = routeMod;
  assert.equal(typeof POST, "function", "POST handler must be exported");

  let ipCounter = 1;
  const makeReq = (payload, headers = {}) => {
    const reqHeaders = new Headers(headers);
    if (!reqHeaders.has("x-forwarded-for")) {
      reqHeaders.set("x-forwarded-for", `10.0.0.${ipCounter++}`);
    }
    return {
      headers: reqHeaders,
      json: async () => payload,
    };
  };

  const makeBadJsonReq = () => ({
    headers: new Headers({ "x-forwarded-for": `10.0.0.${ipCounter++}` }),
    json: async () => {
      throw new SyntaxError("Unexpected token");
    },
  });

  // 3.1 Valid payload (with clinicName)
  {
    const res = await POST(
      makeReq({
        name: "  Dr. Sarah Jenkins  ",
        email: "sarah@clinic.com",
        clinicName: "Care Clinic",
        message: "We would like to onboard 5 doctors.",
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.received, true);
  }

  // 3.2 Valid payload (clinicName omitted, extra unknown field ignored safely)
  {
    const res = await POST(
      makeReq({
        name: "Jo",
        email: "jo@example.org",
        subject: "Ignored legacy field",
        message: "1234567890",
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.received, true);
  }

  // 3.3 Oversized Content-Length (DoS / scalability guard -> 413)
  {
    const res = await POST(
      makeReq({}, { "content-length": String(64 * 1024) })
    );
    assert.equal(res.status, 413);
  }

  // 3.4 Malformed JSON -> 400
  {
    const res = await POST(makeBadJsonReq());
    assert.equal(res.status, 400);
  }

  // 3.5 Non-object JSON payloads (array, null, string) -> 400
  for (const invalidBody of [[], null, "hello", 123]) {
    const res = await POST(makeReq(invalidBody));
    assert.equal(res.status, 400, `Expected 400 for body ${JSON.stringify(invalidBody)}`);
  }

  // 3.6 Whitespace-only / too-short name -> 400
  for (const badName of ["", "   ", "A"]) {
    const res = await POST(
      makeReq({
        name: badName,
        email: "valid@clinic.com",
        message: "Valid message with enough length.",
      })
    );
    assert.equal(res.status, 400);
  }

  // 3.7 Invalid email formats -> 400
  for (const badEmail of ["", "not-an-email", "a@b", "user@.com", "a b@c.com"]) {
    const res = await POST(
      makeReq({
        name: "Valid Name",
        email: badEmail,
        message: "Valid message with enough length.",
      })
    );
    assert.equal(res.status, 400, `Expected 400 for email "${badEmail}"`);
  }

  // 3.8 Too-short / whitespace-only message -> 400
  for (const badMsg of ["", "         ", "Too short"]) {
    const res = await POST(
      makeReq({
        name: "Valid Name",
        email: "valid@clinic.com",
        message: badMsg,
      })
    );
    assert.equal(res.status, 400);
  }

  // 3.9 Control character / CRLF injection -> 400
  for (const injected of [
    { name: "Evil\r\nBcc: victim@x.com", email: "a@b.com", clinicName: "" },
    { name: "Valid Name", email: "a@b.com\n", clinicName: "" },
    { name: "Valid Name", email: "a@b.com", clinicName: "Clinic\x00Name" },
  ]) {
    const res = await POST(
      makeReq({
        ...injected,
        message: "Valid message with enough length.",
      })
    );
    assert.equal(res.status, 400, "Control characters in header-like fields must be rejected");
  }

  // 3.10 Upper boundary length enforcement -> 400
  {
    const resTooLongName = await POST(
      makeReq({
        name: "A".repeat(121),
        email: "a@b.com",
        message: "Valid message with enough length.",
      })
    );
    assert.equal(resTooLongName.status, 400);

    const resTooLongMsg = await POST(
      makeReq({
        name: "Valid Name",
        email: "a@b.com",
        message: "M".repeat(3001),
      })
    );
    assert.equal(resTooLongMsg.status, 400);

    const resExactMaxMsg = await POST(
      makeReq({
        name: "A".repeat(120),
        email: "a@b.com",
        clinicName: "C".repeat(150),
        message: "M".repeat(3000),
      })
    );
    assert.equal(resExactMaxMsg.status, 200);
  }

  // 3.11 Message NUL/control-char rejection (400) while allowing newlines
  {
    const resNul = await POST(
      makeReq({
        name: "Valid Name",
        email: "a@b.com",
        message: "Hello\x00world valid length",
      })
    );
    assert.equal(resNul.status, 400);

    const resNewline = await POST(
      makeReq({
        name: "Valid Name",
        email: "a@b.com",
        message: "Line one\nLine two valid length",
      })
    );
    assert.equal(resNewline.status, 200);
  }

  // 3.12 Streaming body size limit without Content-Length header -> 413
  {
    const encoder = new TextEncoder();
    const oversizedChunk = encoder.encode("A".repeat(33 * 1024));
    const streamReq = {
      headers: new Headers({ "x-forwarded-for": `10.0.0.${ipCounter++}` }),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(oversizedChunk);
          controller.close();
        },
      }),
    };
    const resStream = await POST(streamReq);
    assert.equal(resStream.status, 413);
  }

  // 3.13 IP-based rate limiting -> 429 on 6th request even if leftmost XFF is spoofed
  {
    const rateIp = "192.168.99.99";
    for (let i = 0; i < 5; i++) {
      const r = await POST(
        makeReq(
          {
            name: "Valid Name",
            email: "a@b.com",
            message: "Valid message with enough length.",
          },
          { "x-forwarded-for": `1.2.3.${i}, ${rateIp}` }
        )
      );
      assert.equal(r.status, 200);
    }
    const rBlocked = await POST(
      makeReq(
        {
          name: "Valid Name",
          email: "a@b.com",
          message: "Valid message with enough length.",
        },
        { "x-forwarded-for": `9.9.9.9, ${rateIp}` }
      )
    );
    assert.equal(rBlocked.status, 429);
  }

  // 3.14 Delivery forwarding (503 unconfigured in prod, 200/502 with webhook)
  {
    const prevEnv = process.env.NODE_ENV;
    const prevWebhook = process.env.CONTACT_WEBHOOK_URL;
    const prevFetch = globalThis.fetch;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.CONTACT_WEBHOOK_URL;
      const rUnconfigured = await POST(
        makeReq({
          name: "Valid Name",
          email: "a@b.com",
          message: "Valid message with enough length.",
        })
      );
      assert.equal(rUnconfigured.status, 503);

      process.env.CONTACT_WEBHOOK_URL = "https://example.invalid/webhook";
      globalThis.fetch = async () => ({ ok: true, status: 200 });
      const rOk = await POST(
        makeReq({
          name: "Valid Name",
          email: "a@b.com",
          message: "Valid message with enough length.",
        })
      );
      assert.equal(rOk.status, 200);

      globalThis.fetch = async () => ({ ok: false, status: 500 });
      const rFail = await POST(
        makeReq({
          name: "Valid Name",
          email: "a@b.com",
          message: "Valid message with enough length.",
        })
      );
      assert.equal(rFail.status, 502);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevWebhook === undefined) delete process.env.CONTACT_WEBHOOK_URL;
      else process.env.CONTACT_WEBHOOK_URL = prevWebhook;
      globalThis.fetch = prevFetch;
    }
  }
  } finally {
    if (prevTrustedProxy === undefined) delete process.env.TRUSTED_PROXY_COUNT;
    else process.env.TRUSTED_PROXY_COUNT = prevTrustedProxy;
  }
}

// ---------------------------------------------------------------------------
// SUITE 4: /contact, /terms, /privacy SSR Pages & Content Integrity
// ---------------------------------------------------------------------------
{
  const sharedMocks = {
    "next/link": LinkMock,
    "@/components/landing/Navbar": () => React.createElement("nav", { "data-testid": "navbar" }),
    "@/components/landing/Footer": () => React.createElement("footer", { "data-testid": "footer" }),
    "@/components/landing/ContactForm": () =>
      React.createElement("div", { "data-testid": "contact-form" }),
    "@/config/brand.config": makeBrandMock("Apex Health"),
  };

  const ContactPageMod = loadTsModule("app/contact/page.tsx", sharedMocks);
  const contactPageHtml = renderToStaticMarkup(React.createElement(ContactPageMod.default));
  assert.equal(contactPageHtml.includes('data-testid="contact-form"'), true);
  assert.equal(ContactPageMod.metadata.title, "Contact - Apex Health");

  const TermsPageMod = loadTsModule("app/terms/page.tsx", sharedMocks);
  const termsHtml = renderToStaticMarkup(React.createElement(TermsPageMod.default));
  assert.equal(termsHtml.includes("Terms of Service"), true);
  assert.equal(termsHtml.includes("Apex Health"), true);
  assert.equal(termsHtml.includes('href="/contact"'), true);

  const PrivacyPageMod = loadTsModule("app/privacy/page.tsx", sharedMocks);
  const privacyHtml = renderToStaticMarkup(React.createElement(PrivacyPageMod.default));
  assert.equal(privacyHtml.includes("Privacy and Policy"), true);
  assert.equal(privacyHtml.includes("Apex Health"), true);
  assert.equal(privacyHtml.includes('href="/contact"'), true);
}

await runApiTests();
console.log("PASS: Issue #135 footer, contact form, API edge-cases, and legal pages suite passed.");
