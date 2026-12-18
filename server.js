const express = require("express");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const session = require("express-session");
const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;
const { CloudinaryStorage } = require("multer-storage-cloudinary");

require("dotenv").config();
console.log("CLOUDINARY NEW SERVER CODE RUNNING");
const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;

// ===============================
// Cloudinary Configuration
// ===============================

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// ===============================
// MongoDB Product Model
// ===============================

const productSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  category: { type: String, required: true },
  price: { type: Number, required: true },
  image: { type: String, required: true },
  imagePublicId: { type: String, default: "" }
}, { timestamps: true });

const Product = mongoose.model("Product", productSchema);

// ===============================
// MongoDB Order Model
// ===============================

const orderSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  customer: {
    name: String,
    phone: String,
    address: String
  },
  items: [{
    productId: String,
    name: String,
    price: Number,
    quantity: Number,
    subtotal: Number
  }],
  total: Number,
  paymentMethod: String,
  deliveryMethod: String,
  status: String,
  createdAt: String
});

const Order = mongoose.model("Order", orderSchema);

// ===============================
// Folders and Middleware
// ===============================

const publicDir = path.join(__dirname, "public");

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
  secret: process.env.SESSION_SECRET || "nayab-local-development-secret",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production"
  }
}));

// Admin Panel
app.get("/admin", (req, res) => {
  res.sendFile(path.join(publicDir, "admin.html"));
});

app.use(express.static(publicDir));

// ===============================
// Cloudinary Image Storage
// ===============================

const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: "nayab-cosmetic/products",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    public_id: (req, file) => {
      return Date.now() + "-" + crypto.randomUUID();
    },
    transformation: [
      { width: 1200, height: 1200, crop: "limit" }
    ]
  }
});

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("केवल JPG, PNG और WEBP इमेज अपलोड करें।"));
    }
  }
});
// ===============================
// Customer: Get Products
// ===============================

app.get("/api/products", async (req, res) => {
  try {
    const products = await Product.find()
      .sort({ createdAt: -1 })
      .lean();

    res.json(products);
  } catch (error) {
    console.error("Products fetch error:", error);
    res.status(500).json({
      error: "Products load nahi ho sake."
    });
  }
});

// ===============================
// Admin Login
// ===============================

app.post("/api/login", (req, res) => {
  const password = process.env.ADMIN_PASSWORD;

  if (!password) {
    return res.status(500).json({
      error: "Admin password सेट नहीं है।"
    });
  }

  if (req.body.password !== password) {
    return res.status(401).json({
      error: "गलत पासवर्ड।"
    });
  }

  req.session.isAdmin = true;

  res.json({ success: true });
});

// ===============================
// Admin Logout
// ===============================

app.post("/api/logout", (req, res) => {
  req.session.destroy((error) => {
    if (error) {
      return res.status(500).json({
        error: "Logout nahi ho saka."
      });
    }

    res.clearCookie("connect.sid");
    res.json({ success: true });
  });
});

// ===============================
// Admin Authentication
// ===============================

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) {
    return next();
  }

  return res.status(401).json({
    error: "पहले Admin Login करें।"
  });
}

// ===============================
// Admin: Add Product
// ===============================

app.post(
  "/api/admin/products",
  requireAdmin,
  upload.single("image"),
  async (req, res) => {
    try {
      const name = (req.body.name || "").trim();
      const category = (req.body.category || "").trim();
      const price = Number(req.body.price);

      if (
        !name ||
        !category ||
        req.body.price === undefined ||
        req.body.price === "" ||
        !Number.isFinite(price) ||
        price < 0 ||
        !req.file
      ) {
        if (req.file && req.file.filename) {
          await cloudinary.uploader.destroy(req.file.filename);
        }

        return res.status(400).json({
          error: "नाम, सही कीमत, कैटेगरी और इमेज भरें।"
        });
      }
      console.log("Uploaded Image URL:", req.file.path);
      console.log("Cloudinary Public ID:", req.file.filename);

      const product = await Product.create({
        id: crypto.randomUUID(),
        name,
        category,
        price,
        image: req.file.path,
        imagePublicId: req.file.filename
      });

      res.status(201).json({
        success: true,
        product
      });

    } catch (error) {
      console.error("Product save error:", error);

      if (req.file && req.file.filename) {
        try {
          await cloudinary.uploader.destroy(req.file.filename);
        } catch (deleteError) {
          console.error("Cloudinary cleanup error:", deleteError);
        }
      }

      res.status(500).json({
        error: "Product MongoDB mein save nahi ho saka."
      });
    }
  }
);
// ===============================
// Admin: Delete Product
// ===============================

app.delete("/api/admin/products/:id", requireAdmin, async (req, res) => {
  try {
    const product = await Product.findOneAndDelete({
      id: req.params.id
    });

    if (!product) {
      return res.status(404).json({
        error: "प्रोडक्ट नहीं मिला।"
      });
    }

    // Delete image from Cloudinary
    if (product.imagePublicId) {
      try {
        await cloudinary.uploader.destroy(product.imagePublicId);
      } catch (imageError) {
        console.error("Cloudinary image delete error:", imageError);
      }
    }

    res.json({ success: true });

  } catch (error) {
    console.error("Product delete error:", error);

    res.status(500).json({
      error: "Product delete nahi ho saka."
    });
  }
});

// ===============================
// Customer: Place Order
// ===============================

app.post("/api/orders", async (req, res) => {
  try {
    const { customer, items } = req.body;

    if (
      !customer ||
      typeof customer.name !== "string" ||
      !customer.name.trim() ||
      typeof customer.phone !== "string" ||
      !/^[0-9+\-\s()]{10,18}$/.test(customer.phone.trim()) ||
      typeof customer.address !== "string" ||
      !customer.address.trim() ||
      customer.address.trim().length < 5
    ) {
      return res.status(400).json({
        error: "Sahi naam, mobile number aur delivery address bharein."
      });
    }

    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.length > 30
    ) {
      return res.status(400).json({
        error: "Cart mein valid products add karein."
      });
    }

    const orderItems = [];
    const seenIds = new Set();

    for (const item of items) {
      const id = String(item.id || "");
      const qty = Number(item.quantity);

      if (
        !id ||
        seenIds.has(id) ||
        !Number.isInteger(qty) ||
        qty < 1 ||
        qty > 20
      ) {
        return res.status(400).json({
          error: "Product ya quantity sahi nahi hai."
        });
      }

      seenIds.add(id);

      const product = await Product.findOne({ id }).lean();

      if (!product) {
        return res.status(400).json({
          error: "Cart mein ek product ab available nahi hai."
        });
      }

      const price = Number(product.price);

      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({
          error: "Product ki price sahi nahi hai."
        });
      }

      orderItems.push({
        productId: String(product.id),
        name: String(product.name),
        price,
        quantity: qty,
        subtotal: price * qty
      });
    }

    const total = orderItems.reduce(
      (sum, item) => sum + item.subtotal,
      0
    );

    const order = await Order.create({
      id: crypto.randomUUID(),
      customer: {
        name: customer.name.trim().slice(0, 100),
        phone: customer.phone.trim(),
        address: customer.address.trim().slice(0, 500)
      },
      items: orderItems,
      total,
      paymentMethod: "Cash on Delivery",
      deliveryMethod: "Home Delivery",
      status: "Pending",
      createdAt: new Date().toISOString()
    });

    res.status(201).json({
      success: true,
      message: "Order place ho gaya!",
      orderId: order.id,
      total: order.total
    });

  } catch (error) {
    console.error("Order error:", error);

    res.status(500).json({
      error: "Order save nahi ho saka. Dobara try karein."
    });
  }
});
// ===============================
// Upload Error Handler
// ===============================

app.use((err, req, res, next) => {
  console.error("Server error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error:
        err.code === "LIMIT_FILE_SIZE"
          ? "इमेज 5 MB से छोटी होनी चाहिए।"
          : err.message
    });
  }

  res.status(400).json({
    error: err.message || "कुछ गलत हुआ।"
  });
});

// ===============================
// Check Environment Variables
// ===============================

const requiredEnv = [
  "MONGODB_URI",
  "ADMIN_PASSWORD",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET"
];

const missingEnv = requiredEnv.filter(
  (key) => !process.env[key]
);

if (missingEnv.length > 0) {
  console.error("Missing .env variables:", missingEnv.join(", "));
  process.exit(1);
}

// ===============================
// Connect MongoDB and Start Server
// ===============================

mongoose.connect(process.env.MONGODB_URI)
  .then(() => {
    console.log("MongoDB Atlas Connected Successfully");

    app.listen(PORT, () => {
      console.log("Nayab Cosmetic: http://localhost:" + PORT);
      console.log("Admin Panel: http://localhost:" + PORT + "/admin");
    });
  })
  .catch((error) => {
    console.error("MongoDB Connection Error:", error.message);
    process.exit(1);
  });