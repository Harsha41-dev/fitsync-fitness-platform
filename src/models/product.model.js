import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
    {
        seller: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            index: true
        },
        name: {
            type: String,
            required: [true, "Product name is required"],
            trim: true
        },
        description: {
            type: String,
            required: [true, "Product description is required"]
        },
        price: {
            type: Number,
            required: [true, "Product price is required"],
            min: [0, "Price cannot be negative"]
        },
        mrp: {
            type: Number,
            min: [0, "MRP cannot be negative"],
            default: null
        },
        image: {
            type: String,
            required: [true, "Product image is required"]
        },
        images: {
            type: [String],
            default: undefined
        },
        category: {
            type: String,
            required: [true, "Product category is required"],
            enum: ["supplements", "equipment", "clothing", "accessories"]
        },
        stock: {
            type: Number,
            required: [true, "Stock quantity is required"],
            min: [0, "Stock cannot be negative"]
        },
        status: {
            type: String,
            enum: ["available", "out-of-stock"],
            default: "available"
        },
        isPublished: {
            type: Boolean,
            default: true
        },
        metadata: {
            type: Map,
            of: String,
            default: undefined
        }
    },
    {
        timestamps: true
    }
);

productSchema.pre("validate", function (next) {
    const gallery = Array.isArray(this.images)
        ? this.images.map((value) => String(value || "").trim()).filter(Boolean)
        : [];
    const primaryImage = String(this.image || "").trim();

    const dedupedGallery = [];
    const seenImages = new Set();

    [primaryImage, ...gallery].forEach((value) => {
        if (!value || seenImages.has(value)) {
            return;
        }
        seenImages.add(value);
        dedupedGallery.push(value);
    });

    if (dedupedGallery.length) {
        this.images = dedupedGallery;
        this.image = dedupedGallery[0];
    }

    if (this.mrp === undefined || this.mrp === null) {
        this.mrp = this.price;
    }

    if (this.price > this.mrp) {
        this.price = this.mrp;
    }

    next();
});

const Product = mongoose.model("Product", productSchema);
export default Product;
