import sharp from "sharp";
import { Router, type Request } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { issueAdminHandoff } from "../admin-handoff.js";
import { profileUpdateBody } from "../security/profile-update.js";
import { db, inTransaction } from "../db.js";
import { adminSchemaStatus } from "../admin-schema.js";
import { HttpError } from "../errors.js";
import { hashPassword, verifyPassword } from "../security/password.js";
import {
  createAccessToken,
  requireAuth,
  verifyAccessToken
} from "../security/token.js";

const router = Router();

const positiveId = z.coerce.number().int().positive();
const pageNumber = z.coerce.number().int().positive().default(1);
const sizeValue = z.union([
  z.string().trim().min(1).max(20),
  z.number().finite().transform(String)
]);
const deliveryBody = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(6).max(20),
  address: z.string().trim().min(5).max(255)
});

function orderNote(note: unknown): Record<string, unknown> {
  if (typeof note !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(note);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function deliveryFromNote(note: unknown) {
  const delivery = deliveryBody.safeParse(orderNote(note).delivery);
  return delivery.success ? delivery.data : null;
}

const demoVietQrAccount = "0000000000";
const demoVietQrBank = "970422";

const demoPaymentRecord = z.object({
  provider: z.literal("vietqr-demo"),
  status: z.enum(["pending", "paid"]),
  amount: z.number().nonnegative(),
  content: z.string().trim().min(1).max(40),
  account: z.union([z.literal(demoVietQrAccount), z.null()]),
  paidAt: z.string().optional()
});

type DemoPayment = z.infer<typeof demoPaymentRecord>;

const codPaymentRecord = z.object({
  provider: z.literal("cod"),
  status: z.literal("unpaid")
});

type CodPayment = z.infer<typeof codPaymentRecord>;
type OrderPayment = DemoPayment | CodPayment;

function paymentFromNote(note: unknown): DemoPayment | null {
  const payment = demoPaymentRecord.safeParse(orderNote(note).payment);
  return payment.success ? payment.data : null;
}

function orderPaymentFromNote(note: unknown): OrderPayment | null {
  return paymentFromNote(note) ?? (codPaymentRecord.safeParse(orderNote(note).payment).success
    ? codPaymentRecord.parse(orderNote(note).payment)
    : null);
}

function publicOrderPayment(payment: OrderPayment) {
  return payment.provider === "cod" ? payment : publicDemoPayment(payment);
}

function vietQrImagePath(payment: Pick<DemoPayment, "amount" | "content">) {
  return `/vietqr_demo.png?amount=${Math.round(payment.amount)}&addInfo=${encodeURIComponent(payment.content)}`;
}

function publicDemoPayment(payment: DemoPayment) {
  return { ...payment, account: demoVietQrAccount, qrImagePath: vietQrImagePath(payment) };
}

const vietQrCache = new Map<string, Buffer>();

async function renderDemoVietQr(amount: number, addInfo: string) {
  const key = `${amount}|${addInfo}`;
  const cached = vietQrCache.get(key);
  if (cached) return cached;
  const url = `https://img.vietqr.io/image/${demoVietQrBank}-${demoVietQrAccount}-print.svg?amount=${amount}&addInfo=${encodeURIComponent(addInfo)}&accountName=${encodeURIComponent("SHOESAPP DEMO")}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new HttpError(502, "VietQR did not return an image", "VIETQR_UNAVAILABLE");
  const png = await sharp(Buffer.from(await response.arrayBuffer())).png().toBuffer();
  if (vietQrCache.size > 40) vietQrCache.clear();
  vietQrCache.set(key, png);
  return png;
}

const userIdBody = z.object({ user_id: positiveId });
const productIdBody = userIdBody.extend({ product_id: positiveId });
const cartItemBody = productIdBody.extend({
  quantity: z.coerce.number().int().min(1).max(99),
  size: sizeValue
});
const cartIdentityBody = productIdBody.extend({ size: sizeValue });

type ProductRow = RowDataPacket & {
  images: string | null;
  stockTotal?: number;
};

type UserRow = RowDataPacket & {
  id: number;
  email: string;
  password: string;
  name: string | null;
  address: string | null;
  phone: string | null;
  role: "customer" | "admin";
  session_version: number;
  is_active: number;
};

function imageArray(rows: ProductRow[]): Array<Record<string, unknown> & { images: string[] }> {
  return rows.map((row) => ({
    ...(row as Record<string, unknown>),
    images: row.images ? row.images.split(",") : [],
    ...(row.stockTotal === undefined ? {} : { soldOut: Number(row.stockTotal) <= 0 })
  }));
}

async function activeProductPredicate(): Promise<string> {
  const schema = await adminSchemaStatus();

  if (!schema.archive || !schema.stock) {
    throw new HttpError(
      503,
      "Inventory database is not initialized",
      "MIGRATION_REQUIRED"
    );
  }

  const published = `
    NOT EXISTS (
      SELECT 1
      FROM product_archive pa
      WHERE pa.product_id = p.id
    )
  `;

  return published;
}

const stockTotalSql = "COALESCE((SELECT SUM(ps.quantity) FROM product_stock ps WHERE ps.product_id = p.id), 0) AS stockTotal";

function authenticatedUserId(request: Request): number {
  if (!request.auth) {
    throw new HttpError(401, "Authentication required", "UNAUTHORIZED");
  }
  return request.auth.userId;
}

function assertOwnUser(request: Request, requestedUserId: number): number {
  const userId = authenticatedUserId(request);
  if (requestedUserId !== userId) {
    throw new HttpError(403, "You cannot access another user's data", "FORBIDDEN");
  }
  return userId;
}

function publicUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    address: user.address,
    phone: user.phone
  };
}

router.get(["/", "/index.php"], async (_request, response) => {
  const visible = await activeProductPredicate();
  const [products] = await db.query<ProductRow[]>(`
    SELECT
      p.id,
      p.name AS name,
      p.id_type AS idType,
      t.name AS nameType,
      p.price,
      p.color,
      p.material,
      p.description,
      p.new AS isNew,
      p.inCollection,
      ${stockTotalSql},
      GROUP_CONCAT(i.link) AS images
    FROM product p
    LEFT JOIN images i ON p.id = i.id_product
    INNER JOIN product_type t ON t.id = p.id_type
    WHERE ${visible}
    GROUP BY p.id, p.name, p.id_type, t.name, p.price, p.color, p.material, p.description, p.new, p.inCollection
    ORDER BY p.new DESC, p.id DESC
  `);
  const [types] = await db.query<RowDataPacket[]>("SELECT * FROM product_type");

  response.json({ type: types, product: imageArray(products) });
});

router.get("/get_inCollection.php", async (_request, response) => {
  const visible = await activeProductPredicate();
  const [products] = await db.query<ProductRow[]>(`
    SELECT
      p.id,
      p.name AS name,
      p.id_type AS idType,
      t.name AS nameType,
      p.price,
      p.color,
      p.material,
      p.description,
      ${stockTotalSql},
      GROUP_CONCAT(i.link) AS images
    FROM product p
    LEFT JOIN images i ON p.id = i.id_product
    INNER JOIN product_type t ON t.id = p.id_type
    WHERE p.inCollection = 1 AND ${visible}
    GROUP BY p.id, p.name, p.id_type, t.name, p.price, p.color, p.material, p.description
    LIMIT 8
  `);

  response.json(imageArray(products));
});

router.get("/get_collection.php", async (request, response) => {
  const visible = await activeProductPredicate();
  const { page } = z.object({ page: pageNumber }).parse(request.query);
  const limit = 3;
  const offset = (page - 1) * limit;
  const [products] = await db.execute<ProductRow[]>(`
    SELECT
      p.id, p.name, p.id_type, p.price, p.color, p.material,
      p.description, p.new, p.inCollection, ${stockTotalSql}, GROUP_CONCAT(i.link) AS images
    FROM product p
    INNER JOIN images i ON i.id_product = p.id
    WHERE p.inCollection = 1 AND ${visible}
    GROUP BY p.id, p.name, p.id_type, p.price, p.color, p.material,
      p.description, p.new, p.inCollection
    LIMIT ? OFFSET ?
  `, [limit, offset]);

  response.json(imageArray(products));
});

router.get("/product_by_type.php", async (request, response) => {
  const visible = await activeProductPredicate();
  const { id_type: typeId, page, sort, min_price: minPrice, max_price: maxPrice } = z.object({
    id_type: positiveId,
    page: pageNumber,
    sort: z.enum(["latest", "price_asc", "price_desc"]).default("latest"),
    min_price: z.coerce.number().nonnegative().optional(),
    max_price: z.coerce.number().nonnegative().optional()
  }).parse(request.query);
  const limit = 10;
  const offset = (page - 1) * limit;
  const orderBy = sort === "price_asc" ? "p.price ASC, p.id DESC" :
    sort === "price_desc" ? "p.price DESC, p.id DESC" : "p.id DESC";
  const [products] = await db.execute<ProductRow[]>(`
    SELECT
      p.id, p.name, p.id_type, p.price, p.color, p.material,
      p.description, p.new, p.inCollection, t.name AS nameType, ${stockTotalSql},
      GROUP_CONCAT(i.link) AS images
    FROM product p
    INNER JOIN product_type t ON t.id = p.id_type
    LEFT JOIN images i ON i.id_product = p.id
    WHERE p.id_type = ?
      AND ${visible}
      AND (? IS NULL OR p.price >= ?)
      AND (? IS NULL OR p.price <= ?)
    GROUP BY p.id, p.name, p.id_type, p.price, p.color, p.material,
      p.description, p.new, p.inCollection, t.name
    ORDER BY ${orderBy}
    LIMIT ? OFFSET ?
  `, [typeId, minPrice ?? null, minPrice ?? null, maxPrice ?? null, maxPrice ?? null, limit, offset]);

  response.json(imageArray(products));
});

router.get("/product_detail.php", async (request, response) => {
  const visible = await activeProductPredicate();
  const { id } = z.object({ id: positiveId }).parse(request.query);
  const [products] = await db.execute<ProductRow[]>(`
    SELECT
      p.id,
      p.name AS nameProduct,
      p.id_type AS idType,
      t.name AS nameType,
      p.price,
      p.color,
      p.material,
      p.description,
      ${stockTotalSql},
      GROUP_CONCAT(i.link) AS images
    FROM product p
    LEFT JOIN images i ON p.id = i.id_product
    INNER JOIN product_type t ON t.id = p.id_type
    WHERE p.id = ? AND ${visible}
    GROUP BY p.id, p.name, p.id_type, t.name, p.price, p.color, p.material, p.description
  `, [id]);

  response.json(imageArray(products));
});

router.get("/product_stock.php", async (request, response) => {
  const { id } = z.object({ id: positiveId }).parse(request.query);
  const visible = await activeProductPredicate();
  const [products] = await db.execute<RowDataPacket[]>(
    `SELECT p.id FROM product p WHERE p.id = ? AND ${visible} LIMIT 1`, [id]
  );
  if (!products.length) throw new HttpError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const [sizes] = await db.execute<RowDataPacket[]>(
    "SELECT size, quantity FROM product_stock WHERE product_id = ? ORDER BY size", [id]
  );
  response.setHeader("Cache-Control", "no-store");

  response.json({
    tracked: true,
    totalStock: sizes.reduce(
      (total, row) => total + Number(row.quantity),
      0
    ),
    sizes: sizes.map((row) => ({
      size: String(row.size),
      quantity: Number(row.quantity)
    }))
  });
});

router.get("/search.php", async (request, response) => {
  const visible = await activeProductPredicate();
  const parsed = z.object({ key: z.string().trim().min(3).max(100) }).safeParse(request.query);
  if (!parsed.success) {
    response.type("text/plain").send("NHAP_TU_KHOA");
    return;
  }

  const pattern = `%${parsed.data.key}%`;
  const [products] = await db.execute<ProductRow[]>(`
    SELECT
      p.id, p.name, p.id_type, p.price, p.color, p.material,
      p.description, p.new, p.inCollection, ${stockTotalSql}, GROUP_CONCAT(i.link) AS images
    FROM product p
    LEFT JOIN images i ON p.id = i.id_product
    WHERE (p.name LIKE ? OR p.material LIKE ? OR p.description LIKE ?) AND ${visible}
    GROUP BY p.id, p.name, p.id_type, p.price, p.color, p.material,
      p.description, p.new, p.inCollection
  `, [pattern, pattern, pattern]);

  response.json(imageArray(products));
});

router.post("/register.php", async (request, response) => {
  const parsed = z.object({
    email: z.email().max(255).transform((value) => value.toLowerCase()),
    password: z.string().min(8).max(128).refine((value) => Buffer.byteLength(value, "utf8") <= 72),
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().min(6).max(20),
    address: z.string().trim().min(1).max(255)
  }).safeParse(request.body);

  if (!parsed.success) {
    response.type("text/plain").send("KHONG_THANH_CONG");
    return;
  }

  const { email, password, name, phone, address } = parsed.data;
  const [existing] = await db.execute<RowDataPacket[]>(
    "SELECT id FROM users WHERE email = ? LIMIT 1",
    [email]
  );
  if (existing.length > 0) {
    response.type("text/plain").send("KHONG_THANH_CONG");
    return;
  }

  const passwordHash = await hashPassword(password);
  await db.execute(
    "INSERT INTO users (email, password, name, phone, address) VALUES (?, ?, ?, ?, ?)",
    [email, passwordHash, name, phone, address]
  );
  response.type("text/plain").send("THANH_CONG");
});

router.post("/login.php", async (request, response) => {
  const parsed = z.object({
    email: z.email().max(255).transform((value) => value.toLowerCase()),
    password: z.string().min(1).max(128).refine((value) => Buffer.byteLength(value, "utf8") <= 72)
  }).safeParse(request.body);
  if (!parsed.success) {
    response.type("text/plain").send("SAI_THONG_TIN_DANG_NHAP");
    return;
  }

  const [users] = await db.execute<UserRow[]>(
    "SELECT id, email, password, name, address, phone, role, session_version, is_active FROM users WHERE email = ? LIMIT 1",
    [parsed.data.email]
  );
  const user = users[0];
  if (!user) {
    response.type("text/plain").send("SAI_THONG_TIN_DANG_NHAP");
    return;
  }
  if (user.role === "admin") {
    // Older Expo bundles expect a customer object, so keep their generic failure response.
    if (request.get("X-ShoesApp-Admin-Login") !== "1") {
      response.type("text/plain").send("SAI_THONG_TIN_DANG_NHAP");
      return;
    }
    const valid = Boolean(user.is_active) && Buffer.byteLength(parsed.data.password, "utf8") <= 72 &&
      await bcrypt.compare(parsed.data.password, user.password);
    if (!valid) {
      response.type("text/plain").send("SAI_THONG_TIN_DANG_NHAP");
      return;
    }
    response.setHeader("Cache-Control", "no-store");
    response.json({
      role: "admin", email: user.email,
      handoff: issueAdminHandoff(user.id, user.session_version)
    });
    return;
  }
  if (user.role !== "customer" || !user.is_active) {
    response.type("text/plain").send("SAI_THONG_TIN_DANG_NHAP");
    return;
  }

  const passwordResult = await verifyPassword(parsed.data.password, user.password);
  if (!passwordResult.valid) {
    response.type("text/plain").send("SAI_THONG_TIN_DANG_NHAP");
    return;
  }

  if (passwordResult.needsUpgrade) {
    const upgradedHash = await hashPassword(parsed.data.password);
    await db.execute("UPDATE users SET password = ? WHERE id = ?", [upgradedHash, user.id]);
  }

  response.json({ role: "customer", token: createAccessToken(user), user: publicUser(user) });
});

router.post("/check_login.php", requireAuth, async (request, response) => {
  const userId = authenticatedUserId(request);
  const [users] = await db.execute<UserRow[]>(
    "SELECT id, email, password, name, address, phone FROM users WHERE id = ? AND role = 'customer' AND is_active = 1 LIMIT 1",
    [userId]
  );
  const user = users[0];
  if (!user) {
    throw new HttpError(401, "User no longer exists", "INVALID_TOKEN");
  }

  response.json({ token: createAccessToken(user), user: publicUser(user) });
});

router.post("/refresh_token.php", async (request, response) => {
  const parsed = z.object({ token: z.string().min(1) }).safeParse(request.body);
  if (!parsed.success) {
    response.type("text/plain").send("TOKEN_KHONG_HOP_LE");
    return;
  }

  try {
    const auth = verifyAccessToken(parsed.data.token);
    const [accounts] = await db.execute<RowDataPacket[]>(
      "SELECT id FROM users WHERE id = ? AND email = ? AND role = 'customer' AND is_active = 1 LIMIT 1",
      [auth.userId, auth.email]
    );
    response.type("text/plain").send(accounts.length ?
      createAccessToken({ id: auth.userId, email: auth.email }) : "TOKEN_KHONG_HOP_LE");
  } catch {
    response.type("text/plain").send("TOKEN_KHONG_HOP_LE");
  }
});

router.post("/change_info.php", requireAuth, async (request, response) => {
  const body = profileUpdateBody.parse(request.body);
  const userId = authenticatedUserId(request);

  await db.execute(
    "UPDATE users SET name = ?, phone = ?, address = ? WHERE id = ?",
    [body.name, body.phone, body.address, userId]
  );
  const [users] = await db.execute<UserRow[]>(
    "SELECT id, email, password, name, address, phone FROM users WHERE id = ? LIMIT 1",
    [userId]
  );
  const user = users[0];
  if (!user) {
    throw new HttpError(404, "User not found", "USER_NOT_FOUND");
  }
  response.json(publicUser(user));
});

router.get("/get_cart.php", requireAuth, async (request, response) => {
  const { user_id: requestedUserId } = z.object({ user_id: positiveId }).parse(request.query);
  const userId = assertOwnUser(request, requestedUserId);
  const [cart] = await db.execute<ProductRow[]>(`
    SELECT c.*, p.name, p.price, p.id_type AS idType, p.color, p.material, p.description, pics.images
    FROM cart c
    INNER JOIN product p ON p.id = c.product_id
    LEFT JOIN (SELECT id_product, GROUP_CONCAT(link) AS images FROM images GROUP BY id_product) pics
      ON pics.id_product = p.id
    WHERE c.user_id = ? AND c.checked = 0
    ORDER BY c.id DESC
  `, [userId]);
  response.json(imageArray(cart));
});

router.post("/add_cart.php", requireAuth, async (request, response) => {
  const body = cartItemBody.parse(request.body);
  const userId = assertOwnUser(request, body.user_id);
  const [product] = await db.execute<RowDataPacket[]>(
    "SELECT id FROM product WHERE id = ? LIMIT 1",
    [body.product_id]
  );
  if (product.length === 0) {
    throw new HttpError(404, "Product not found", "PRODUCT_NOT_FOUND");
  }
  const [existingCart] = await db.execute<RowDataPacket[]>(
    "SELECT COALESCE(SUM(quantity), 0) AS quantity FROM cart WHERE user_id = ? AND product_id = ? AND size = ? AND checked = 0",
    [userId, body.product_id, body.size]
  );
  const combinedQuantity = Number(existingCart[0]?.quantity ?? 0) + body.quantity;
  if (combinedQuantity > 99) {
    throw new HttpError(409, "The maximum quantity is 99", "QUANTITY_LIMIT");
  }
  await assertAvailableStock(
    body.product_id,
    body.size,
    combinedQuantity
  );

  await db.execute(
    "INSERT INTO cart (user_id, product_id, quantity, size, checked) VALUES (?, ?, ?, ?, 0)",
    [userId, body.product_id, body.quantity, body.size]
  );
  response.type("text/plain").send("THANH_CONG");
});

router.post("/change_quantity_cart.php", requireAuth, async (request, response) => {
  const body = cartItemBody.parse(request.body);
  const userId = assertOwnUser(request, body.user_id);
  const [matchingCart] = await db.execute<RowDataPacket[]>(
    "SELECT COUNT(*) AS lines FROM cart WHERE user_id = ? AND product_id = ? AND size = ? AND checked = 0",
    [userId, body.product_id, body.size]
  );
  const lines = Number(matchingCart[0]?.lines ?? 0);
  if (!lines) throw new HttpError(404, "Cart item not found", "CART_ITEM_NOT_FOUND");
  await assertAvailableStock(body.product_id, body.size, body.quantity * lines);
  await db.execute(
    "UPDATE cart SET quantity = ? WHERE user_id = ? AND product_id = ? AND size = ? AND checked = 0",
    [body.quantity, userId, body.product_id, body.size]
  );
  response.type("text/plain").send("THANH_CONG");
});

router.post("/delete_cart.php", requireAuth, async (request, response) => {
  const body = cartIdentityBody.parse(request.body);
  const userId = assertOwnUser(request, body.user_id);
  await db.execute(
    "DELETE FROM cart WHERE user_id = ? AND product_id = ? AND size = ?",
    [userId, body.product_id, body.size]
  );
  response.type("text/plain").send("THANH_CONG");
});

router.post("/delete_all_cart.php", requireAuth, async (request, response) => {
  const body = userIdBody.parse(request.body);
  const userId = assertOwnUser(request, body.user_id);
  await db.execute("DELETE FROM cart WHERE user_id = ?", [userId]);
  response.type("text/plain").send("THANH_CONG");
});

router.get("/get_favor.php", requireAuth, async (request, response) => {
  const { user_id: requestedUserId } = z.object({ user_id: positiveId }).parse(request.query);
  const userId = assertOwnUser(request, requestedUserId);
  const [favorites] = await db.execute<ProductRow[]>(`
    SELECT f.product_id, p.id, p.name, p.price, p.id_type AS idType, p.color, p.material, p.description, pics.images
    FROM favor f
    INNER JOIN product p ON p.id = f.product_id
    LEFT JOIN (SELECT id_product, GROUP_CONCAT(link) AS images FROM images GROUP BY id_product) pics
      ON pics.id_product = p.id
    WHERE f.user_id = ?
    ORDER BY f.product_id DESC
  `, [userId]);
  response.json(imageArray(favorites));
});

router.post("/add_favor.php", requireAuth, async (request, response) => {
  const body = productIdBody.parse(request.body);
  const userId = assertOwnUser(request, body.user_id);
  const [product] = await db.execute<RowDataPacket[]>(
    "SELECT id FROM product WHERE id = ? LIMIT 1",
    [body.product_id]
  );
  if (product.length === 0) {
    throw new HttpError(404, "Product not found", "PRODUCT_NOT_FOUND");
  }

  await db.execute(`
    INSERT INTO favor (user_id, product_id)
    SELECT ?, ? FROM DUAL
    WHERE NOT EXISTS (
      SELECT 1 FROM favor WHERE user_id = ? AND product_id = ?
    )
  `, [userId, body.product_id, userId, body.product_id]);
  response.type("text/plain").send("THANH_CONG");
});

router.post("/delete_favor.php", requireAuth, async (request, response) => {
  const body = productIdBody.parse(request.body);
  const userId = assertOwnUser(request, body.user_id);
  await db.execute(
    "DELETE FROM favor WHERE user_id = ? AND product_id = ?",
    [userId, body.product_id]
  );
  response.type("text/plain").send("THANH_CONG");
});
async function assertAvailableStock(
  productId: number,
  size: string,
  quantity: number
): Promise<void> {
  const visible = await activeProductPredicate();

  const [rows] = await db.execute<RowDataPacket[]>(
    `
      SELECT COALESCE(ps.quantity, 0) AS quantity
      FROM product p
      LEFT JOIN product_stock ps
        ON ps.product_id = p.id
        AND ps.size = ?
      WHERE p.id = ?
        AND ${visible}
      LIMIT 1
    `,
    [size, productId]
  );

  if (!rows.length) {
    throw new HttpError(
      404,
      "Product is unavailable",
      "PRODUCT_NOT_FOUND"
    );
  }

  const available = Number(rows[0]?.quantity ?? 0);

  if (quantity > available) {
    throw new HttpError(
      409,
      `Only ${available} items available in size ${size}`,
      "OUT_OF_STOCK"
    );
  }
}

router.get("/vietqr_demo.png", async (request, response) => {
  const { amount, addInfo } = z.object({
    amount: z.coerce.number().int().min(0).max(100_000_000),
    addInfo: z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N} ]+$/u)
  }).parse(request.query);
  const png = await renderDemoVietQr(amount, addInfo);
  response.setHeader("Content-Type", "image/png");
  response.setHeader("Cache-Control", "public, max-age=86400");
  response.send(png);
});

router.post("/cart.php", requireAuth, async (request, response) => {
  const body = z.object({
    token: z.string().optional(),
    method: z.enum(["vietqr", "cod"]).default("vietqr"),
    fromBag: z.boolean().default(false),
    delivery: deliveryBody,
    arrayDetail: z.array(z.object({
      id: positiveId,
      quantity: z.coerce.number().int().min(1).max(99),
      size: sizeValue
    })).min(1).max(100)
  }).parse(request.body);
  const userId = authenticatedUserId(request);
  const schema = await adminSchemaStatus();
  if (!schema.archive || !schema.stock) {
    throw new HttpError(503, "Inventory database is not initialized", "MIGRATION_REQUIRED");
  }

  const created = await inTransaction(async (connection) => {
    const productIds = [...new Set(body.arrayDetail.map((item) => item.id))];
    const placeholders = productIds.map(() => "?").join(", ");
    const [products] = await connection.execute<(RowDataPacket & { id: number; price: number })[]>(
      `SELECT id, price FROM product WHERE id IN (${placeholders}) FOR UPDATE`,
      productIds
    );
    const prices = new Map(products.map((product) => [product.id, Number(product.price)]));

    if (prices.size !== productIds.length) {
      throw new HttpError(404, "One or more products no longer exist", "PRODUCT_NOT_FOUND");
    }

    const [archived] = await connection.execute<RowDataPacket[]>(
      `SELECT product_id FROM product_archive WHERE product_id IN (${placeholders})`, productIds
    );
    if (archived.length) throw new HttpError(409, "An archived product cannot be ordered", "PRODUCT_ARCHIVED");

    const inventory: Array<{ id: number; size: string; quantity: number }> = [];
    const [stockRows] = await connection.execute<(RowDataPacket & {
      product_id: number; size: string; quantity: number
    })[]>(`
      SELECT product_id, size, quantity FROM product_stock
      WHERE product_id IN (${placeholders}) ORDER BY product_id, size FOR UPDATE
    `, productIds);
    const available = new Map(stockRows.map((row) => [`${row.product_id}:${row.size}`, Number(row.quantity)]));
    const needed = new Map<string, { id: number; size: string; quantity: number }>();
    for (const item of body.arrayDetail) {
      const key = `${item.id}:${item.size}`;
      const current = needed.get(key);
      needed.set(key, { id: item.id, size: item.size, quantity: (current?.quantity || 0) + item.quantity });
    }
    for (const [key, item] of needed) {
      if ((available.get(key) || 0) < item.quantity) {
        throw new HttpError(409, `Size ${item.size} is out of stock`, "OUT_OF_STOCK");
      }
      await connection.execute(
        "UPDATE product_stock SET quantity = quantity - ? WHERE product_id = ? AND size = ?",
        [item.quantity, item.id, item.size]
      );
      inventory.push(item);
    }

    const total = body.arrayDetail.reduce(
      (sum, item) => sum + (prices.get(item.id) ?? 0) * item.quantity,
      0
    );
    const [billResult] = await connection.execute<ResultSetHeader>(
      "INSERT INTO bill (id_customer, total, note) VALUES (?, ?, ?)",
      [userId, total, JSON.stringify({ delivery: body.delivery, inventory })]
    );
    const payment: OrderPayment = body.method === "cod"
      ? { provider: "cod", status: "unpaid" }
      : {
        provider: "vietqr-demo",
        status: "pending",
        amount: total,
        content: `SHOES ${billResult.insertId}`,
        account: demoVietQrAccount
      };
    await connection.execute(
      "UPDATE bill SET note = ? WHERE id = ?",
      [JSON.stringify({ delivery: body.delivery, inventory, payment }), billResult.insertId]
    );

    for (const item of body.arrayDetail) {
      const price = prices.get(item.id);
      if (price === undefined) {
        throw new HttpError(404, "Product no longer exists", "PRODUCT_NOT_FOUND");
      }
      await connection.execute(
        "INSERT INTO bill_detail (id_bill, id_product, quantity, price, size) VALUES (?, ?, ?, ?, ?)",
        [billResult.insertId, item.id, item.quantity, price, item.size]
      );
    }
    if (body.fromBag) {
      await connection.execute("DELETE FROM cart WHERE user_id = ? AND checked = 0", [userId]);
    }
    return { orderId: billResult.insertId, total, payment };
  });

  response.json({
    orderId: created.orderId,
    total: created.total,
    payment: publicOrderPayment(created.payment)
  });
});

router.post("/demo_payment.php", requireAuth, async (request, response) => {
  const { id_bill: billId } = z.object({ id_bill: positiveId }).parse(request.body);
  const userId = authenticatedUserId(request);
  const payment = await inTransaction(async (connection) => {
    const [orders] = await connection.execute<RowDataPacket[]>(
      "SELECT id, status, note FROM bill WHERE id = ? AND id_customer = ? FOR UPDATE",
      [billId, userId]
    );
    if (!orders.length) throw new HttpError(404, "Order not found", "ORDER_NOT_FOUND");
    if (Number(orders[0]!.status) === 3) {
      throw new HttpError(409, "A cancelled order cannot be marked paid", "ORDER_CANCELLED");
    }
    const note = orderNote(orders[0]!.note);
    const current = paymentFromNote(orders[0]!.note);
    if (!current) throw new HttpError(409, "This order has no demo payment", "DEMO_PAYMENT_UNAVAILABLE");
    if (current.status === "paid") return current;
    const paid: DemoPayment = {
      ...current,
      status: "paid",
      account: demoVietQrAccount,
      paidAt: new Date().toISOString()
    };
    await connection.execute(
      "UPDATE bill SET note = ? WHERE id = ?",
      [JSON.stringify({ ...note, payment: paid }), billId]
    );
    return paid;
  });
  response.json({ id: billId, payment: publicDemoPayment(payment) });
});

router.post("/order_history.php", requireAuth, async (request, response) => {
  const userId = authenticatedUserId(request);
  const [orders] = await db.execute<RowDataPacket[]>(`
    SELECT b.id, b.date_order, b.status, b.total, b.note
    FROM bill b
    WHERE b.id_customer = ?
    ORDER BY b.date_order DESC, b.id DESC
  `, [userId]);
  response.json(orders.map(({ note, ...order }) => {
    const payment = orderPaymentFromNote(note);
    return {
      ...order,
      delivery: deliveryFromNote(note),
      payment: payment ? publicOrderPayment(payment) : null
    };
  }));
});

router.get("/order_history_detail.php", requireAuth, async (request, response) => {
  const { id_bill: billId } = z.object({ id_bill: positiveId }).parse(request.query);
  const userId = authenticatedUserId(request);
  const [details] = await db.execute<ProductRow[]>(`
    SELECT bd.*, p.name, p.color, p.material, pics.images
    FROM bill_detail bd
    INNER JOIN bill b ON b.id = bd.id_bill
    LEFT JOIN product p ON p.id = bd.id_product
    LEFT JOIN (SELECT id_product, GROUP_CONCAT(link) AS images FROM images GROUP BY id_product) pics
      ON pics.id_product = p.id
    WHERE bd.id_bill = ? AND b.id_customer = ?
  `, [billId, userId]);
  response.json(imageArray(details));
});

export default router;
