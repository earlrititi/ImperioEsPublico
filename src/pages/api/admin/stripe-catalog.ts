import type { APIRoute } from "astro";
import { failure, limited, privateJson, requireAdmin } from "../../../lib/reservations";
import { stripe } from "../../../lib/stripe";

export const prerender = false;

/** Read-only mirror of Stripe's product catalogue. Stripe remains the source of truth. */
export const GET: APIRoute = async context => {
  try {
    await requireAdmin(context);
    await limited(context.request, "admin_stripe_catalog", 30);
    const products: Array<Record<string, unknown>> = [];
    let startingAfter: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await stripe.products.list({
        active: context.url.searchParams.get("status") === "active" ? true :
          context.url.searchParams.get("status") === "archived" ? false : undefined,
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
        expand: ["data.default_price"],
      });
      products.push(...result.data.map(product => ({
        id: product.id,
        name: product.name,
        description: product.description,
        active: product.active,
        images: product.images,
        metadata: product.metadata,
        created: product.created,
        updated: product.updated,
        defaultPrice: typeof product.default_price === "object" && product.default_price ? {
          id: product.default_price.id,
          active: product.default_price.active,
          currency: product.default_price.currency,
          unitAmount: product.default_price.unit_amount,
          recurring: product.default_price.recurring,
          type: product.default_price.type,
        } : null,
      })));
      if (!result.has_more || !result.data.length) break;
      startingAfter = result.data[result.data.length - 1].id;
    }
    return privateJson({ products, source: "stripe", readOnly: true, syncedAt: new Date().toISOString() });
  } catch (error) {
    return failure(error);
  }
};
