import type { APIRoute } from "astro";
import { failure, limited, privateJson, requireAdmin } from "../../../lib/reservations";
import { stripe } from "../../../lib/stripe";

export const prerender = false;

/** Complete paginated read-through of Stripe products and prices. Stripe remains the source of truth. */
export const GET: APIRoute = async context => {
  try {
    await requireAdmin(context);
    await limited(context.request, "admin_stripe_catalog", 20);
    const status = context.url.searchParams.get("status");
    if (status && !["all", "active", "archived"].includes(status)) {
      return privateJson({ error: "INVALID_INPUT" }, 400);
    }
    const active = status === "active" ? true : status === "archived" ? false : undefined;
    const products: Array<Record<string, unknown>> = [];
    let productCursor: string | undefined;
    let productsTruncated = false;
    for (let page = 0; page < 100; page++) {
      const result = await stripe.products.list({
        ...(active === undefined ? {} : { active }),
        limit: 100,
        ...(productCursor ? { starting_after: productCursor } : {}),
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
        defaultPriceId: typeof product.default_price === "string"
          ? product.default_price
          : product.default_price?.id ?? null,
      })));
      if (!result.has_more || !result.data.length) break;
      productCursor = result.data[result.data.length - 1].id;
      if (page === 99) productsTruncated = true;
    }

    const pricesByProduct = new Map<string, Array<Record<string, unknown>>>();
    let priceCursor: string | undefined;
    let pricesTruncated = false;
    let priceCount = 0;
    for (let page = 0; page < 100; page++) {
      const result = await stripe.prices.list({
        ...(active === undefined ? {} : { active }),
        limit: 100,
        ...(priceCursor ? { starting_after: priceCursor } : {}),
      });
      for (const price of result.data) {
        const productId = typeof price.product === "string" ? price.product : price.product.id;
        const values = pricesByProduct.get(productId) ?? [];
        values.push({
          id: price.id,
          active: price.active,
          currency: price.currency,
          unitAmount: price.unit_amount,
          recurring: price.recurring,
          type: price.type,
          nickname: price.nickname,
          lookupKey: price.lookup_key,
          created: price.created,
          taxBehavior: price.tax_behavior,
        });
        pricesByProduct.set(productId, values);
        priceCount++;
      }
      if (!result.has_more || !result.data.length) break;
      priceCursor = result.data[result.data.length - 1].id;
      if (page === 99) pricesTruncated = true;
    }

    const enriched = products.map(product => {
      const prices = pricesByProduct.get(String(product.id)) ?? [];
      return {
        ...product,
        prices,
        priceCount: prices.length,
        defaultPrice: prices.find(price => price.id === product.defaultPriceId) ?? null,
      };
    });
    return privateJson({
      products: enriched,
      source: "stripe",
      readOnly: true,
      complete: !productsTruncated && !pricesTruncated,
      truncated: productsTruncated || pricesTruncated,
      counts: {
        products: products.length,
        activeProducts: products.filter(product => product.active).length,
        archivedProducts: products.filter(product => !product.active).length,
        prices: priceCount,
        activePrices: enriched.reduce((sum, product) => sum + (product.prices as Array<{active:boolean}>).filter(price => price.active).length, 0),
      },
      syncedAt: new Date().toISOString(),
    });
  } catch (error) {
    return failure(error);
  }
};
