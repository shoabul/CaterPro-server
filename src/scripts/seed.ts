import crypto from "crypto";
import { ObjectId } from "mongodb";
import { connectDB, closeDB, collections } from "../config/db.js";
import { env } from "../config/env.js";
import { getAuth } from "../lib/auth.js";
import type { CategoryDoc, PackageDoc, BookingDoc, TransactionDoc, ReviewDoc } from "../types/domain.js";

async function ensureUser(params: {
  name: string;
  email: string;
  password: string;
  role: "admin" | "manager" | "customer";
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
  businessPhone?: string;
  businessAddress?: string;
  businessImage?: string;
}): Promise<string> {
  const email = params.email.toLowerCase();
  const existing = await collections.users().findOne({ email });
  if (existing) {
    await collections.users().updateOne(
      { _id: existing._id },
      {
        $set: {
          role: params.role,
          isActive: true,
          phone: params.phone || existing.phone || "",
          address: params.address || existing.address || "",
          businessName: params.businessName || existing.businessName || "",
          businessDescription:
            params.businessDescription || existing.businessDescription || "",
          businessPhone: params.businessPhone || existing.businessPhone || "",
          businessAddress: params.businessAddress || existing.businessAddress || "",
          businessImage: params.businessImage || existing.businessImage || "",
          updatedAt: new Date()
        }
      }
    );
    return String(existing._id);
  }

  const auth = getAuth();
  const res = await auth.api.signUpEmail({
    body: {
      name: params.name,
      email,
      password: params.password
    }
  });

  const userId = res.user.id;
  const filter = ObjectId.isValid(userId) ? { _id: new ObjectId(userId) } : { email };
  await collections.users().updateOne(filter, {
    $set: {
      role: params.role,
      isActive: true,
      phone: params.phone || "",
      address: params.address || "",
      businessName: params.businessName || "",
      businessDescription: params.businessDescription || "",
      businessPhone: params.businessPhone || "",
      businessAddress: params.businessAddress || "",
      businessImage: params.businessImage || "",
      updatedAt: new Date()
    }
  });

  const reloaded = await collections.users().findOne({ email });
  return String(reloaded!._id);
}

async function seed() {
  await connectDB();
  console.log("[Seed] Connected to MongoDB.");

  const adminId = await ensureUser({
    name: env.SEED_ADMIN_NAME,
    email: env.SEED_ADMIN_EMAIL,
    password: env.SEED_ADMIN_PASSWORD,
    role: "admin",
    phone: "+880 1700-000001",
    address: "Gulshan 2, Dhaka"
  });

  const manager1Id = await ensureUser({
    name: "Dhanmondi Royal Kitchen",
    email: "manager@caterpro.com",
    password: "Manager@CaterPro2026!",
    role: "manager",
    phone: "+880 1711-223344",
    address: "Road 27, Dhanmondi, Dhaka",
    businessName: "Dhanmondi Royal Kitchen",
    businessDescription:
      "Heritage Bangladeshi and Mughlai wedding caterers serving Dhaka gatherings with live stations, brassware hospitality, and punctual teams since 2016.",
    businessPhone: "+880 1711-223344",
    businessAddress: "House 14, Road 27, Dhanmondi, Dhaka",
    businessImage:
      "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=800&q=80"
  });

  const manager2Id = await ensureUser({
    name: "Saffron Table Catering",
    email: "saffron@caterpro.com",
    password: "Manager@CaterPro2026!",
    role: "manager",
    phone: "+880 1812-334455",
    address: "Banani Road 11, Dhaka",
    businessName: "Saffron Table Catering",
    businessDescription:
      "Modern corporate lunch spreads, rooftop cocktail menus, and artisanal outdoor BBQ feasts crafted fresh with locally sourced ingredients.",
    businessPhone: "+880 1812-334455",
    businessAddress: "Plot 42, Road 11, Banani, Dhaka",
    businessImage:
      "https://images.unsplash.com/photo-1528605248644-14dd04022da1?auto=format&fit=crop&w=800&q=80"
  });

  const customerId = await ensureUser({
    name: "Nadia Rahman",
    email: "customer@caterpro.com",
    password: "Customer@CaterPro2026!",
    role: "customer",
    phone: "+880 1911-445566",
    address: "Uttara Sector 7, Dhaka"
  });

  console.log("[Seed] Users ready:", { adminId, manager1Id, manager2Id, customerId });

  const now = new Date();
  const categoriesSeed: Omit<CategoryDoc, "_id">[] = [
    {
      name: "Wedding Catering",
      slug: "wedding-catering",
      description: "Grand banquet spreads, royal biryani, and plated hospitality for weddings and receptions.",
      image: "https://images.unsplash.com/photo-1519225421980-715cb0215aed?auto=format&fit=crop&w=800&q=80",
      isActive: true,
      createdAt: now,
      updatedAt: now
    },
    {
      name: "Corporate Catering",
      slug: "corporate-catering",
      description: "Punctual executive lunches, conference buffets, and artisanal coffee breaks.",
      image: "https://images.unsplash.com/photo-1528605248644-14dd04022da1?auto=format&fit=crop&w=800&q=80",
      isActive: true,
      createdAt: now,
      updatedAt: now
    },
    {
      name: "Birthday Party",
      slug: "birthday-party",
      description: "Crowd-pleasing finger foods, sliders, live grills, and celebratory dessert bars.",
      image: "https://images.unsplash.com/photo-1530103862676-de8c9debad1d?auto=format&fit=crop&w=800&q=80",
      isActive: true,
      createdAt: now,
      updatedAt: now
    },
    {
      name: "Outdoor Event",
      slug: "outdoor-event",
      description: "Charcoal BBQ stations, garden buffets, and weather-ready service teams.",
      image: "https://images.unsplash.com/photo-1464366400600-7168b8af9bc3?auto=format&fit=crop&w=800&q=80",
      isActive: true,
      createdAt: now,
      updatedAt: now
    },
    {
      name: "Family Gathering",
      slug: "family-gathering",
      description: "Warm home-style feasts and comforting traditional platters for intimate reunions.",
      image: "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=800&q=80",
      isActive: true,
      createdAt: now,
      updatedAt: now
    }
  ];

  for (const cat of categoriesSeed) {
    await collections.categories().updateOne(
      { slug: cat.slug },
      { $setOnInsert: cat },
      { upsert: true }
    );
  }

  const existingPkgCount = await collections.packages().countDocuments({});
  if (existingPkgCount === 0) {
    const packagesSeed: Omit<PackageDoc, "_id">[] = [
      {
        name: "Royal Heritage Wedding Feast",
        description:
          "Our signature wedding banquet featuring slow-cooked Old Dhaka kacchi biryani, saffron chicken roast, live kebab skewers, and warm gulab jamun.",
        categorySlug: "wedding-catering",
        categoryName: "Wedding Catering",
        image: "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=1000&q=80",
        pricePerPerson: 1250,
        minGuests: 100,
        location: "Dhaka Metro",
        additionalInfo: "Includes uniformed waitstaff, chafing setup, melamine/ceramic tableware, and 4 hours of service.",
        menuItems: [
          { id: crypto.randomUUID(), name: "Shahi Mutton Kacchi", description: "Aged basmati layered with marinated mutton, saffron, and golden potatoes.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Biye Bari Chicken Roast", description: "Creamy spiced roast finished with ghee, cashews, and caramelized onion.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Reshmi Malai Kebab", description: "Char-grilled minced skewers brushed with butter and mint chutney.", foodCategory: "Appetizer" },
          { id: crypto.randomUUID(), name: "Borhani & Saffron Lassi", description: "Traditional spiced yogurt drink served chilled in glass dispensers.", foodCategory: "Beverage" },
          { id: crypto.randomUUID(), name: "Zafrani Jorda & Firni", description: "Classic sweet rice studded with raisins, almonds, and clay-pot firni.", foodCategory: "Dessert" }
        ],
        managerId: manager1Id,
        managerName: "Dhanmondi Royal Kitchen",
        businessName: "Dhanmondi Royal Kitchen",
        businessEmail: "manager@caterpro.com",
        businessPhone: "+880 1711-223344",
        businessAddress: "House 14, Road 27, Dhanmondi, Dhaka",
        ratingAvg: 4.9,
        ratingCount: 42,
        isFeatured: true,
        isAvailable: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      },
      {
        name: "Executive Summit Buffet",
        description:
          "Balanced corporate lunch buffet designed for board meetings, product launches, and all-day workshops with zero mess and sharp plating.",
        categorySlug: "corporate-catering",
        categoryName: "Corporate Catering",
        image: "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=1000&q=80",
        pricePerPerson: 650,
        minGuests: 30,
        location: "Gulshan / Banani / Motijheel",
        additionalInfo: "Delivered in insulated hotboxes 45 minutes prior to lunch break with compostable or ceramic service options.",
        menuItems: [
          { id: crypto.randomUUID(), name: "Herb-Grilled Chicken Supreme", description: "Roasted chicken breast with rosemary jus and seasonal veggies.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Butter Garlic Rice", description: "Fluffy aromatic rice tossed with toasted garlic and parsley.", foodCategory: "Side Dish" },
          { id: crypto.randomUUID(), name: "Mediterranean Chickpea Salad", description: "Crisp cucumber, feta, cherry tomatoes, and lemon oregano dressing.", foodCategory: "Appetizer" },
          { id: crypto.randomUUID(), name: "Dark Chocolate Mousse Cups", description: "Individual chilled Belgian cocoa mousse topped with berry dust.", foodCategory: "Dessert" },
          { id: crypto.randomUUID(), name: "Brewed Coffee & Mint Lemonade", description: "Freshly brewed Arabica urn paired with chilled mint cooler.", foodCategory: "Beverage" }
        ],
        managerId: manager2Id,
        managerName: "Saffron Table Catering",
        businessName: "Saffron Table Catering",
        businessEmail: "saffron@caterpro.com",
        businessPhone: "+880 1812-334455",
        businessAddress: "Plot 42, Road 11, Banani, Dhaka",
        ratingAvg: 4.8,
        ratingCount: 28,
        isFeatured: true,
        isAvailable: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      },
      {
        name: "Garden BBQ & Live Grill",
        description:
          "Interactive outdoor charcoal grill experience for lawn parties, rooftop socials, and winter evenings under string lights.",
        categorySlug: "outdoor-event",
        categoryName: "Outdoor Event",
        image: "https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=1000&q=80",
        pricePerPerson: 850,
        minGuests: 40,
        location: "Dhaka & Savar",
        additionalInfo: "Live grill chef, portable charcoal pits, canopy lighting hooks, and smoke-safe spacing.",
        menuItems: [
          { id: crypto.randomUUID(), name: "Smoky Peri-Peri Chicken", description: "Bone-in grilled chicken basted in house chili citrus glaze.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Charred Beef Seekh Kebab", description: "Hand-minced spiced beef skewers grilled over hot embers.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Garlic Butter Naan", description: "Blistered flatbreads brushed with herb butter straight off the grill.", foodCategory: "Side Dish" },
          { id: crypto.randomUUID(), name: "Grilled Corn & Coleslaw", description: "Charred sweet corn ribs with creamy apple-cabbage slaw.", foodCategory: "Appetizer" },
          { id: crypto.randomUUID(), name: "Iced Peach Tea", description: "House-steeped black tea shaken with peach puree and ice.", foodCategory: "Beverage" }
        ],
        managerId: manager2Id,
        managerName: "Saffron Table Catering",
        businessName: "Saffron Table Catering",
        businessEmail: "saffron@caterpro.com",
        businessPhone: "+880 1812-334455",
        businessAddress: "Plot 42, Road 11, Banani, Dhaka",
        ratingAvg: 4.9,
        ratingCount: 19,
        isFeatured: true,
        isAvailable: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      },
      {
        name: "Milestone Birthday Bash",
        description:
          "Vibrant party spread tailored for milestone birthdays — loaded sliders, crispy appetizers, pasta bake, and artisan mini tarts.",
        categorySlug: "birthday-party",
        categoryName: "Birthday Party",
        image: "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=1000&q=80",
        pricePerPerson: 480,
        minGuests: 50,
        location: "Dhaka City",
        additionalInfo: "Kid-friendly mild seasoning available upon request in special instructions.",
        menuItems: [
          { id: crypto.randomUUID(), name: "Smoked Chicken Sliders", description: "Brioche buns stacked with pulled chicken, cheddar, and aioli.", foodCategory: "Appetizer" },
          { id: crypto.randomUUID(), name: "Baked Penne Alfredo", description: "Creamy parmesan pasta baked until bubbly and golden.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Crispy Peri Fries", description: "Seasoned crinkle fries served with trio of dipping sauces.", foodCategory: "Side Dish" },
          { id: crypto.randomUUID(), name: "Assorted Fruit Tartlets", description: "Vanilla custard pastry shells crowned with seasonal berries.", foodCategory: "Dessert" },
          { id: crypto.randomUUID(), name: "Berry Fizz Mocktail", description: "Sparkling mixed berry cooler with fresh lime wheels.", foodCategory: "Beverage" }
        ],
        managerId: manager1Id,
        managerName: "Dhanmondi Royal Kitchen",
        businessName: "Dhanmondi Royal Kitchen",
        businessEmail: "manager@caterpro.com",
        businessPhone: "+880 1711-223344",
        businessAddress: "House 14, Road 27, Dhanmondi, Dhaka",
        ratingAvg: 4.7,
        ratingCount: 31,
        isFeatured: true,
        isAvailable: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      },
      {
        name: "Homestyle Family Reunion Feast",
        description:
          "Hearty comforting Bengali classics cooked fresh in small batches for anniversaries, religious gatherings, and weekend family dinners.",
        categorySlug: "family-gathering",
        categoryName: "Family Gathering",
        image: "https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=1000&q=80",
        pricePerPerson: 520,
        minGuests: 25,
        location: "Dhaka Metro",
        additionalInfo: "Flexible arrival window and neatly labeled serving dishes for easy hosting.",
        menuItems: [
          { id: crypto.randomUUID(), name: "Morog Polao", description: "Fragrant chinigura rice cooked with tender spiced chicken legs.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Beef Kala Bhuna", description: "Slow-braised dark spiced beef infused with whole aromatics.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Jali Kebab", description: "Crispy golden minced patties served with green chili chutney.", foodCategory: "Appetizer" },
          { id: crypto.randomUUID(), name: "Shahi Tukra", description: "Saffron-milk soaked toast garnished with crushed pistachios.", foodCategory: "Dessert" },
          { id: crypto.randomUUID(), name: "Fresh Lime Cooler", description: "Chilled sweet-tart lime refresher with rock salt.", foodCategory: "Beverage" }
        ],
        managerId: manager1Id,
        managerName: "Dhanmondi Royal Kitchen",
        businessName: "Dhanmondi Royal Kitchen",
        businessEmail: "manager@caterpro.com",
        businessPhone: "+880 1711-223344",
        businessAddress: "House 14, Road 27, Dhanmondi, Dhaka",
        ratingAvg: 4.9,
        ratingCount: 15,
        isFeatured: false,
        isAvailable: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      },
      {
        name: "Artisan Coffee & Pastry Break",
        description:
          "Morning seminar and networking spread featuring flaky croissants, savory tarts, seasonal fruit platters, and espresso bar service.",
        categorySlug: "corporate-catering",
        categoryName: "Corporate Catering",
        image: "https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1000&q=80",
        pricePerPerson: 390,
        minGuests: 25,
        location: "Banani / Gulshan / Baridhara",
        additionalInfo: "Ideal for morning stand-ups, press briefings, and client open houses.",
        menuItems: [
          { id: crypto.randomUUID(), name: "All-Butter Croissants", description: "Baked fresh each morning with strawberry preserve and honey butter.", foodCategory: "Appetizer" },
          { id: crypto.randomUUID(), name: "Smoked Chicken Quiche", description: "Flaky savory tartlets with herb custard and caramelized leeks.", foodCategory: "Main Course" },
          { id: crypto.randomUUID(), name: "Seasonal Fruit Skewers", description: "Watermelon, pineapple, grapes, and mint drizzle.", foodCategory: "Side Dish" },
          { id: crypto.randomUUID(), name: "Walnut Brownie Bites", description: "Rich fudgy chocolate squares dusted with espresso sugar.", foodCategory: "Dessert" },
          { id: crypto.randomUUID(), name: "Specialty Pour-Over & Tea", description: "Single-origin filter coffee alongside masala and green teas.", foodCategory: "Beverage" }
        ],
        managerId: manager2Id,
        managerName: "Saffron Table Catering",
        businessName: "Saffron Table Catering",
        businessEmail: "saffron@caterpro.com",
        businessPhone: "+880 1812-334455",
        businessAddress: "Plot 42, Road 11, Banani, Dhaka",
        ratingAvg: 4.8,
        ratingCount: 12,
        isFeatured: false,
        isAvailable: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      }
    ];

    await collections.packages().insertMany(packagesSeed);
    console.log("[Seed] Inserted 6 catering packages with embedded menu items.");
  }

  const existingBookings = await collections.bookings().countDocuments({});
  if (existingBookings === 0) {
    const pkgs = await collections.packages().find({}).toArray();
    const royal = pkgs.find((p) => p.name.includes("Royal Heritage")) || pkgs[0];
    const exec = pkgs.find((p) => p.name.includes("Executive Summit")) || pkgs[1];
    const bbq = pkgs.find((p) => p.name.includes("Garden BBQ")) || pkgs[2];
    const bday = pkgs.find((p) => p.name.includes("Birthday")) || pkgs[3];

    const monthsAgo = (m: number) => {
      const d = new Date();
      d.setUTCMonth(d.getUTCMonth() - m);
      return d;
    };

    const makeSnapshot = (p: PackageDoc) => ({
      packageId: String(p._id),
      name: p.name,
      description: p.description,
      categorySlug: p.categorySlug,
      categoryName: p.categoryName,
      image: p.image,
      pricePerPerson: p.pricePerPerson,
      minGuests: p.minGuests,
      location: p.location,
      menuItems: p.menuItems,
      managerId: p.managerId,
      managerName: p.managerName,
      businessName: p.businessName,
      businessEmail: p.businessEmail,
      businessPhone: p.businessPhone || ""
    });

    const bookingsSeed: Omit<BookingDoc, "_id">[] = [
      {
        bookingCode: "BK-2041",
        customerId,
        customerName: "Nadia Rahman",
        customerEmail: "customer@caterpro.com",
        managerId: royal.managerId,
        packageId: String(royal._id),
        packageSnapshot: makeSnapshot(royal),
        eventType: "Wedding Reception",
        eventDate: "2026-12-10",
        eventLocation: "Army Golf Club, Dhaka",
        guestCount: 120,
        specialInstructions: "Separate vegetarian platter for 10 guests.",
        pricePerPerson: royal.pricePerPerson,
        totalAmount: royal.pricePerPerson * 120,
        status: "completed",
        paymentStatus: "awaiting_payment",
        timeline: [
          { status: "pending", updatedAt: monthsAgo(2), updatedBy: "Nadia Rahman", note: "Booking submitted." },
          { status: "confirmed", updatedAt: monthsAgo(2), updatedBy: royal.businessName, note: "Accepted." },
          { status: "completed", updatedAt: monthsAgo(0), updatedBy: royal.businessName, note: "Event completed successfully." }
        ],
        createdAt: monthsAgo(2),
        updatedAt: now
      },
      {
        bookingCode: "BK-2038",
        customerId,
        customerName: "Nadia Rahman",
        customerEmail: "customer@caterpro.com",
        managerId: exec.managerId,
        packageId: String(exec._id),
        packageSnapshot: makeSnapshot(exec),
        eventType: "Corporate Workshop",
        eventDate: "2026-11-18",
        eventLocation: "Banani Platinum Suites",
        guestCount: 80,
        specialInstructions: "Coffee service ready by 10:30 AM.",
        pricePerPerson: exec.pricePerPerson,
        totalAmount: exec.pricePerPerson * 80,
        status: "completed",
        paymentStatus: "paid",
        lastTransactionId: "TXN-CP-884120",
        timeline: [
          { status: "pending", updatedAt: monthsAgo(3), updatedBy: "Nadia Rahman" },
          { status: "confirmed", updatedAt: monthsAgo(3), updatedBy: exec.businessName },
          { status: "completed", updatedAt: monthsAgo(1), updatedBy: exec.businessName }
        ],
        reviewSubmitted: true,
        createdAt: monthsAgo(3),
        updatedAt: monthsAgo(1)
      },
      {
        bookingCode: "BK-2045",
        customerId,
        customerName: "Nadia Rahman",
        customerEmail: "customer@caterpro.com",
        managerId: bbq.managerId,
        packageId: String(bbq._id),
        packageSnapshot: makeSnapshot(bbq),
        eventType: "Rooftop Social",
        eventDate: "2027-01-18",
        eventLocation: "Uttara Sector 4 Rooftop",
        guestCount: 60,
        specialInstructions: "Mild spice on peri-peri station.",
        pricePerPerson: bbq.pricePerPerson,
        totalAmount: bbq.pricePerPerson * 60,
        status: "confirmed",
        paymentStatus: "unpaid",
        timeline: [
          { status: "pending", updatedAt: monthsAgo(0), updatedBy: "Nadia Rahman" },
          { status: "confirmed", updatedAt: now, updatedBy: bbq.businessName }
        ],
        createdAt: monthsAgo(0),
        updatedAt: now
      },
      {
        bookingCode: "BK-2049",
        customerId,
        customerName: "Nadia Rahman",
        customerEmail: "customer@caterpro.com",
        managerId: bday.managerId,
        packageId: String(bday._id),
        packageSnapshot: makeSnapshot(bday),
        eventType: "Birthday Celebration",
        eventDate: "2027-02-05",
        eventLocation: "Dhanmondi Lake View Hall",
        guestCount: 70,
        specialInstructions: "Include extra mocktail glasses.",
        pricePerPerson: bday.pricePerPerson,
        totalAmount: bday.pricePerPerson * 70,
        status: "pending",
        paymentStatus: "unpaid",
        timeline: [
          { status: "pending", updatedAt: now, updatedBy: "Nadia Rahman", note: "Awaiting manager confirmation." }
        ],
        createdAt: now,
        updatedAt: now
      }
    ];

    const inserted = await collections.bookings().insertMany(bookingsSeed);
    const paidBookingId = String(inserted.insertedIds[1]);

    const txSeed: Omit<TransactionDoc, "_id"> = {
      transactionId: "TXN-CP-884120",
      bookingId: paidBookingId,
      bookingCode: "BK-2038",
      packageName: exec.name,
      customerId,
      customerName: "Nadia Rahman",
      customerEmail: "customer@caterpro.com",
      managerId: exec.managerId,
      businessName: exec.businessName,
      amount: exec.pricePerPerson * 80,
      currency: "BDT",
      paymentMethod: "VISA-SSLCommerz",
      gateway: "sslcommerz",
      valId: "SEED-VALID-884120",
      status: "paid",
      verifiedAt: monthsAgo(1),
      createdAt: monthsAgo(1),
      updatedAt: monthsAgo(1)
    };
    await collections.transactions().insertOne(txSeed);

    const reviewsSeed: Omit<ReviewDoc, "_id">[] = [
      {
        bookingId: paidBookingId,
        packageId: String(exec._id),
        packageName: exec.name,
        managerId: exec.managerId,
        customerId,
        customerName: "Nadia Rahman",
        customerLocation: "Dhaka",
        rating: 5,
        comment:
          "Paying only after our workshop wrapped gave our finance team complete peace of mind. Crisp presentation and every dish arrived piping hot.",
        createdAt: monthsAgo(1)
      },
      {
        bookingId: "seed-review-2",
        packageId: String(royal._id),
        packageName: royal.name,
        managerId: royal.managerId,
        customerId: "seed-cust-2",
        customerName: "Imran Hossain",
        customerLocation: "Gulshan, Dhaka",
        rating: 5,
        comment:
          "Transparent per-person pricing made comparing menus effortless. Our wedding reception guests are still raving about the mutton kacchi.",
        createdAt: monthsAgo(2)
      },
      {
        bookingId: "seed-review-3",
        packageId: String(bbq._id),
        packageName: bbq.name,
        managerId: bbq.managerId,
        customerId: "seed-cust-3",
        customerName: "Sadia Afrin",
        customerLocation: "Banani, Dhaka",
        rating: 5,
        comment:
          "The CaterPro Assistant recommended the Garden BBQ package within seconds for our 60-guest rooftop party and nailed our exact budget.",
        createdAt: monthsAgo(1)
      }
    ];
    await collections.reviews().insertMany(reviewsSeed);
    console.log("[Seed] Inserted sample bookings, verified transaction, and testimonials.");
  }

  console.log("[Seed] Complete!");
  await closeDB();
}

seed().catch(async (err) => {
  console.error("[Seed] Error:", err);
  await closeDB();
  process.exit(1);
});
