import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins";
import { allowedOrigins, env } from "../config/env.js";
import { getDB, getMongoClient } from "../config/db.js";

let authInstance: ReturnType<typeof createAuthInstance> | null = null;

function createAuthInstance() {
  const db = getDB();
  const client = getMongoClient();

  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET
    };
  }

  const isHttpsProduction =
    env.NODE_ENV === "production" ||
    env.BETTER_AUTH_URL.startsWith("https://") ||
    Boolean(process.env.VERCEL);

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    database: mongodbAdapter(db, { client }),
    trustedOrigins: [...allowedOrigins, env.BETTER_AUTH_URL.replace(/\/$/, "")],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true
    },
    ...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: false // Users can NEVER self-assign manager or admin roles
        },
        isActive: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: ""
        },
        address: {
          type: "string",
          required: false,
          defaultValue: ""
        },
        businessName: {
          type: "string",
          required: false,
          defaultValue: ""
        },
        businessDescription: {
          type: "string",
          required: false,
          defaultValue: ""
        },
        businessPhone: {
          type: "string",
          required: false,
          defaultValue: ""
        },
        businessAddress: {
          type: "string",
          required: false,
          defaultValue: ""
        },
        businessImage: {
          type: "string",
          required: false,
          defaultValue: ""
        }
      }
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            return {
              data: {
                ...user,
                role: "customer",
                isActive: true
              }
            };
          }
        }
      }
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24
    },
    advanced: {
      useSecureCookies: isHttpsProduction,
      defaultCookieAttributes: {
        sameSite: isHttpsProduction ? "none" : "lax",
        secure: isHttpsProduction,
        httpOnly: true,
        path: "/"
      }
    },
    plugins: [
      jwt({
        jwks: {
          keyPairConfig: {
            alg: "EdDSA",
            crv: "Ed25519"
          }
        },
        jwt: {
          expirationTime: "24h",
          definePayload: ({ user }) => ({
            sub: user.id,
            email: user.email,
            name: user.name,
            role: (user as Record<string, unknown>).role ?? "customer"
          })
        }
      })
    ]
  });
}

export function getAuth() {
  if (!authInstance) {
    authInstance = createAuthInstance();
  }
  return authInstance;
}
