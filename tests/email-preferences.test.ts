import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {EMAIL_MARKETING_CONSENT,NEWSLETTER_PDF_PATH} from "../src/config/email-marketing";
import {validFunnel} from "../src/lib/funnel";
import {validInteraction} from "../src/lib/interaction-validation";
import {NEWSLETTER_SEGMENTS} from "../src/lib/newsletter-audience";

test("email opt-ins state commercial purposes and never replace the free download",()=>{
  assert.match(EMAIL_MARKETING_CONSENT,/historias.*lanzamientos.*ofertas/);
  const page=readFileSync("src/pages/newsletter.astro","utf8");
  assert.match(page,/Recibir el PDF/);assert.match(page,/Solo descargar el PDF, sin suscribirme/);
  assert.match(page,/<input type="checkbox" name="marketingConsent" \/>/);
  assert.ok(readFileSync("public"+NEWSLETTER_PDF_PATH).subarray(0,4).equals(Buffer.from("%PDF")));
  const registration=readFileSync("src/pages/registro.astro","utf8");
  assert.match(registration,/EMAIL_MARKETING_CONSENT/);
  assert.match(registration,/name="registration_mode" value="newsletter"/);
  assert.match(registration,/name="registration_mode" value="basic"/);
  assert.match(registration,/registrationMode === "newsletter"/);
  assert.doesNotMatch(registration,/<input[^>]*name="newsletter"/);
});
test("newsletter funnel is consent-gated, bounded and excludes personal URLs",()=>{
  const event={id:"00000000-0000-4000-8000-000000000011",flow:"newsletter",step:4,page:"/newsletter"};
  assert.equal(validFunnel(event),true);assert.equal(validFunnel({...event,step:5}),false);
  assert.equal(validFunnel({...event,page:"/newsletter?email=private@example.com"}),false);
  assert.equal(validInteraction({page:"/newsletter",target:"newsletter-form",event:"click"}),true);
  assert.ok(NEWSLETTER_SEGMENTS.includes("community"));assert.ok(NEWSLETTER_SEGMENTS.includes("newsletter"));
});

test("shirt and pack keep marketing opt-in separate from mandatory purchase terms",()=>{
  const form=readFileSync("src/components/commerce/ReservationForm.tsx","utf8");
  assert.match(form,/checked=\{accepted\} required/);
  assert.match(form,/checked=\{marketing\} disabled=\{detailsDisabled\}/);
  assert.match(form,/marketing,/);
  assert.match(readFileSync("src/pages/api/reservations/index.ts","utf8"),/p_marketing: parsed\.marketing/);
});

test("calendar hosted Stripe checkout requires purchase terms and records only explicit marketing opt-in",()=>{
  const page=readFileSync("src/pages/calendario.astro","utf8");
  const api=readFileSync("src/pages/api/calendar-checkout.ts","utf8");
  assert.match(page,/id="ical-terms-accepted" type="checkbox" required/);
  assert.match(page,/id="ical-marketing-consent" type="checkbox"/);
  assert.match(page,/marketingConsent: marketingInput\.checked/);
  assert.match(api,/body\?\.acceptedTerms !== true/);
  assert.match(api,/body\?\.marketingConsent === true/);
  assert.match(api,/marketing_accepted_at:now/);
  assert.match(api,/requestMarketingVerification/);
});

test("newsletter footer text remains readable on its dark background",()=>{
  const footer=readFileSync("src/components/Footer.jsx","utf8");
  assert.match(footer,/\.footer-newsletter p\{color:inherit;/);
});
