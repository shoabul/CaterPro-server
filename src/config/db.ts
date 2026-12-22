import { MongoClient, type Db, type Collection, type Document } from "mongodb";
import { env } from "./env.js";
import type {
  CategoryDoc,
  PackageDoc,
  BookingDoc,
  TransactionDoc,
  ReviewDoc,
  ContactMessageDoc
} from "../types/domain.js";

let client: MongoClient | null = null;
let database: Db | null = null;

export async function connectDB(): Promise<Db> {
  if (database) return database;

  client = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10000
  });
  await client.connect();
  database = client.db(env.MONGODB_DB_NAME);

  await ensureIndexes(database);
  return database;
}

export function getDB(): Db {
  if (!database) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return database;
}

export function getMongoClient(): MongoClient {
  if (!client) {
    throw new Error("MongoClient not initialized. Call connectDB() first.");
  }
  return client;
}

export async function closeDB(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    database = null;
  }
}

export const collections = {
  users: (): Collection<Document> => getDB().collection("user"),
  categories: (): Collection<CategoryDoc> => getDB().collection<CategoryDoc>("categories"),
  packages: (): Collection<PackageDoc> => getDB().collection<PackageDoc>("packages"),
  bookings: (): Collection<BookingDoc> => getDB().collection<BookingDoc>("bookings"),
  transactions: (): Collection<TransactionDoc> => getDB().collection<TransactionDoc>("transactions"),
  reviews: (): Collection<ReviewDoc> => getDB().collection<ReviewDoc>("reviews"),
  contactMessages: (): Collection<ContactMessageDoc> =>
    getDB().collection<ContactMessageDoc>("contactMessages")
};

async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection("categories").createIndex({ slug: 1 }, { unique: true }),
    db.collection("packages").createIndex({ managerId: 1, isArchived: 1 }),
    db.collection("packages").createIndex({ categorySlug: 1, isAvailable: 1, isArchived: 1 }),
    db.collection("packages").createIndex({ pricePerPerson: 1 }),
    db.collection("packages").createIndex({ name: "text", description: "text" }),
    db.collection("bookings").createIndex({ customerId: 1, createdAt: -1 }),
    db.collection("bookings").createIndex({ managerId: 1, status: 1, createdAt: -1 }),
    db.collection("bookings").createIndex({ bookingCode: 1 }, { unique: true }),
    db.collection("transactions").createIndex({ transactionId: 1 }, { unique: true }),
    db.collection("transactions").createIndex({ bookingId: 1, createdAt: -1 }),
    // Database-level guarantee: at most ONE paid transaction per bookingId
    db.collection("transactions").createIndex(
      { bookingId: 1, status: 1 },
      {
        unique: true,
        partialFilterExpression: { status: "paid" },
        name: "unique_paid_transaction_per_booking"
      }
    ),
    db.collection("reviews").createIndex({ bookingId: 1 }, { unique: true }),
    db.collection("reviews").createIndex({ packageId: 1, createdAt: -1 })
  ]);
}
