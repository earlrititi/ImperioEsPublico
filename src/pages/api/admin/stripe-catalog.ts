import type { APIRoute } from "astro";
import { failure, limited, privateJson, requireAdmin } from "../../../lib/reservations";
import { stripe } from "../../../lib/stripe";
export const prerender = false;
export const GET: APIRoute = async context => {
  try {
    await requireAdmin(context);
    await limited(context.request, "admin_stripe_catalog", 20);
    const products: Array<Record<string, unknown>> = [];
    let productCursor: string | undefined;
    let productsTruncated = false;
    for (const active of [true, false]) {
      let productCursor: string | undefined;
      for (let page = 0; page < 100; page++) {
      const result = await stripe.products.list({ active, limit: 100, ...(productCursor ? { starting_after: productCursor } : {}) });
      products.push(...result.data.map(p => ({
        id:p.id, name:p.name, description:p.description, active:p.active, images:p.images,
        metadata:p.metadata, created:p.created, updated:p.updated,
        defaultPriceId:typeof p.default_price === "string" ? p.default_price : p.default_price?.id ?? null,
      })));
      if (!result.has_more || !result.data.length) break;
      productCursor = result.data[result.data.length - 1].id;
      if (page === 99) productsTruncated = true;
    }
    }
    const pricesByProduct = new Map<string, Array<Record<string, unknown>>>();
    let pricesTruncated = false;
    let priceCount = 0;
    for (const active of [true, false]) {
      let priceCursor: string | undefined;
      for (let page = 0; page < 100; page++) {
      const result = await stripe.prices.list({ active, limit:100, ...(priceCursor ? {starting_after:priceCursor} : {}) });
      for (const price of result.data) {
        const productId = typeof price.product === "string" ? price.product : price.product.id;
        const values = pricesByProduct.get(productId) ?? [];
        values.push({id:price.id,active:price.active,currency:price.currency,unitAmount:price.unit_amount,
          recurring:price.recurring,type:price.type,nickname:price.nickname,lookupKey:price.lookup_key,
          created:price.created,taxBehavior:price.tax_behavior});
        pricesByProduct.set(productId,values); priceCount++;
      }
      if (!result.has_more || !result.data.length) break;
      priceCursor = result.data[result.data.length - 1].id;
      if (page === 99) pricesTruncated = true;
    }
    }
    const enriched = products.map(p => {
      const prices = pricesByProduct.get(String(p.id)) ?? [];
      return {...p,prices,priceCount:prices.length,defaultPrice:prices.find(x=>x.id===p.defaultPriceId) ?? null};
    });
    return privateJson({products:enriched,source:"stripe",readOnly:true,complete:!productsTruncated&&!pricesTruncated,
      truncated:productsTruncated||pricesTruncated,syncedAt:new Date().toISOString(),
      counts:{products:products.length,activeProducts:products.filter(p=>p.active).length,
        archivedProducts:products.filter(p=>!p.active).length,prices:priceCount,
        activePrices:enriched.reduce((n,p)=>n+(p.prices as Array<{active:boolean}>).filter(x=>x.active).length,0)}});
  } catch (error) { return failure(error); }
};
