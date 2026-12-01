import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  isAllowedGoogleMapsHost,
  parseGoogleMapsTitle,
  parseGoogleMapsUrl,
} from "@/lib/geo/google-maps";

// Property tests for the Maps link resolver behind
// `app/api/geo/resolve-maps-link/route.ts`. It takes pasted user text, decides
// whether the host may be fetched, and extracts coordinates from the reply.

/** Only the hosts the resolver is documented to accept. */
const ALLOWED_HOST_SHAPE = /^(maps|www)\.google\.[a-z]{2,}(?:\.[a-z]{2,})?$/;

const hostArb = fc
  .tuple(
    fc.constantFrom(
      "maps",
      "www",
      "evil",
      "maps.google",
      "google",
      "goo",
      "maps.app.goo",
    ),
    fc.constantFrom(
      "com",
      "co.id",
      "google.com",
      "com.evil.test",
      "my-site.dev",
      "a1.com",
      "goo.gl",
    ),
  )
  .map(([label, domain]) => `${label}.${domain}`);

describe("google maps link invariants", () => {
  // 6bcfdd9: the resolver may only fetch from a documented Google Maps host
  // over https. A lookalike or a suffixed host must never be fetched.
  it("accepts only an https URL on a documented Maps host", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("https", "http", "HTTP", "ftp", "javascript"),
        hostArb,
        fc.string({ maxLength: 20 }),
        (scheme, host, tail) => {
          const raw = `${scheme}://${host}/${tail}`;

          if (!isAllowedGoogleMapsHost(raw)) {
            return;
          }

          const parsed = new URL(raw);

          expect(parsed.protocol).toBe("https:");
          expect(
            parsed.hostname === "maps.app.goo.gl" ||
              parsed.hostname === "goo.gl" ||
              ALLOWED_HOST_SHAPE.test(parsed.hostname),
          ).toBe(true);
        },
      ),
    );
  });

  it("rejects a lookalike subdomain under google.com", () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.constantFrom("a", "evil", "maps-", "www2", "x1"), {
            minLength: 1,
            maxLength: 2,
          })
          .map((parts) => parts.join(""))
          .filter((label) => label !== "maps" && label !== "www"),
        (label) => {
          expect(isAllowedGoogleMapsHost(`https://${label}.google.com`)).toBe(
            false,
          );
          expect(
            isAllowedGoogleMapsHost(`https://${label}.google.com/maps/x`),
          ).toBe(false);
        },
      ),
    );
  });

  it("rejects a suffix appended to an allowed host", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          "https://maps.google.com",
          "https://www.google.co.id",
          "https://maps.app.goo.gl",
          "https://goo.gl",
        ),
        fc.string({ minLength: 1, maxLength: 12 }),
        (origin, path) => {
          expect(isAllowedGoogleMapsHost(origin)).toBe(true);
          expect(isAllowedGoogleMapsHost(`${origin}.evil.test/${path}`)).toBe(
            false,
          );
        },
      ),
    );
  });

  // 6bcfdd9: a malformed escape in a pasted link must abort the parse, not the
  // request, and a parsed point must stay on the planet.
  it("parses any pasted text without throwing and stays on the planet", () => {
    const pastedArb = fc.oneof(
      fc.string(),
      fc.constantFrom(
        "",
        "%",
        "%zz",
        "%E0%A4%A",
        "%%%",
        "https://maps.google.com/?q=%",
        "https://maps.google.com/@-6.2,106.8,17z",
        "https://maps.app.goo.gl/%",
        "https://www.google.com/maps/place/x/data=!3d-6.2!4d106.8",
      ),
      fc.webUrl(),
    );

    fc.assert(
      fc.property(pastedArb, (candidate) => {
        const result = parseGoogleMapsUrl(candidate);

        if (result) {
          expect(Number.isFinite(result.latitude)).toBe(true);
          expect(Number.isFinite(result.longitude)).toBe(true);
          expect(Math.abs(result.latitude)).toBeLessThanOrEqual(90);
          expect(Math.abs(result.longitude)).toBeLessThanOrEqual(180);
        }
      }),
    );
  });

  it("returns a title that is trimmed, non-empty and bounded", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (html) => {
        const title = parseGoogleMapsTitle(html);

        if (title === null) {
          return;
        }

        expect(title.length).toBeGreaterThanOrEqual(2);
        expect(title.length).toBeLessThanOrEqual(300);
        expect(title).toBe(title.trim());
        expect(title).not.toContain("<");
      }),
    );
  });
});
