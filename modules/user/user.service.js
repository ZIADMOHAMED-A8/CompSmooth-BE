import { compare } from "bcryptjs";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { compareToken, hashPassword, hashToken } from "../../utils/hash.js";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyOtpVerificationToken,
  verifyRefreshToken,
} from "../../utils/jwt.js";
import { getPaddleClient } from "../../utils/paddle.js";
import { decodeAccessToken } from "../../utils/decodeToken.js";
import { fetchUser } from "../../utils/fetchUser.js";
function serializeUser(user) {
  const { password, refresh_token, ...safeUser } = user;
  return safeUser;
}

function getAuthenticatedUserId(req) {
  const userId = req.user?.userId ?? decodeAccessToken(req).userId;

  if (!userId) {
    throw new AppError("Authentication token is required.", 401);
  }

  return userId;
}

function verifyOtpTokenForPurpose(verificationToken, email, purpose) {
  let payload;

  try {
    payload = verifyOtpVerificationToken(verificationToken);
  } catch {
    throw new AppError("Invalid or expired verification token.", 401);
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    payload.email !== email ||
    payload.purpose !== purpose
  ) {
    throw new AppError("Verification token does not match this request.", 403);
  }
}


export async function register(req, res) {
  let result;

  try {
    result = await registerUser(req.body);
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(200).json({
        success: true,
        message: "If this email is eligible, your sign-up has been processed.",
      });
    }

    throw error;
  }

  if (!result) {
    return res.status(200).json({
      success: true,
      message: "If this email is eligible, your sign-up has been processed.",
    });
  }

  res.status(201).json({
    success: true,
    message: "User registered successfully.",
    data: result,
  });
}

export async function registerUser(input) {
  verifyOtpTokenForPurpose(
    input.verificationToken,
    input.email,
    "SIGN_UP"
  );

  const existingUser = await prisma.users.findUnique({
    where: { email: input.email },
  });

  if (existingUser) {
    return null;
  }

  const hashedPassword = await hashPassword(input.password);
  const freePlanId = process.env.FREE_PLAN_ID;

  if (!freePlanId) {
    throw new AppError("FREE_PLAN_ID is not configured.", 500);
  }

  const freePlan = await prisma.plans.findUnique({
    where: { id: freePlanId },
    select: { id: true },
  });

  if (!freePlan) {
    throw new AppError("Configured free plan does not exist.", 500);
  }

  const user = await prisma.$transaction(async (tx) => {
    const user = await tx.users.create({
      data: {
        email: input.email,
        name: input.name,
        password: hashedPassword,
      },
    });

    await tx.subscriptions.create({
      data: {
        userId: user.id,
        planId: freePlanId,
        startDate: new Date(),
        expirationDate: null,
        status: "ACTIVE",
      },
    });

    return user;
  });

  const tokenPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
  };

  const accessToken = generateAccessToken(tokenPayload);

  const refreshToken = generateRefreshToken({
    userId: user.id,
  });

  const hashedRefreshToken = await hashToken(refreshToken);

  await prisma.users.update({
    where: { id: user.id },
    data: {
      refresh_token: hashedRefreshToken,
    },
  });

  return {
    user: serializeUser(user),
    accessToken,
    refreshToken,
  };
}

export async function resetPassword(req, res) {
  const { email, password, verificationToken } = req.body;

  verifyOtpTokenForPurpose(verificationToken, email, "PASSWORD_RESET");

  const user = await prisma.users.findUnique({
    where: { email },
    select: { id: true },
  });

  if (!user) {
    return res.status(200).json({
      success: true,
      message: "If an account exists with this email, your password has been reset.",
    });
  }

  await prisma.users.update({
    where: { id: user.id },
    data: {
      password: await hashPassword(password),
      refresh_token: null,
    },
  });

  res.status(200).json({
    success: true,
    message: "Password reset successfully.",
  });
}

export async function changePassword(req, res) {
  const userId = getAuthenticatedUserId(req);
  const { currentPassword, newPassword } = req.body;

  const user = await prisma.users.findUnique({
    where: { id: userId },
    select: { id: true, password: true },
  });

  if (!user) {
    throw new AppError("User does not exist.", 404);
  }

  const passwordsMatching = await compare(currentPassword, user.password);

  if (!passwordsMatching) {
    throw new AppError("Current password is incorrect.", 400);
  }

  await prisma.users.update({
    where: { id: user.id },
    data: {
      password: await hashPassword(newPassword),
      refresh_token: null,
    },
  });

  res.status(200).json({
    success: true,
    message: "Password changed successfully.",
  });
}

// function getUserPlan(user) {
//   const [userPlan] = user.subscriptions;
//   user.plan = userPlan ? userPlan.plan.plan : "FREE";
//   return user;
// }



export async function login(req, res) {
  const data = req.body;

  let existingUser = await fetchUser({
    email:data.email
  })

  const passwordsMatching = existingUser
    ? await compare(data.password, existingUser.password)
    : false;

  if (!existingUser || !passwordsMatching) {
    throw new AppError("Invalid email or password.", 401);
  }

  // existingUser = getUserPlan(existingUser);


  const tokenPayload = {
    userId: existingUser.id,
    email: existingUser.email,
    role: existingUser.role,
  };

  const accessToken = generateAccessToken(tokenPayload);
  const refreshToken = generateRefreshToken({
    userId: existingUser.id,
  });

  const hashedRefreshToken = await hashToken(refreshToken);

  await prisma.users.update({
    where: { id: existingUser.id },
    data: { refresh_token: hashedRefreshToken },
  });

  const user = serializeUser(existingUser);

  res.status(200).json({
    success: true,
    data: {
      user,
      accessToken,
      refreshToken,
    },
  });
}

export async function refreshToken(req, res) {
  const { refreshToken: token } = req.body;
  const payload = verifyRefreshToken(token);

  if (!payload || typeof payload !== "object" || !payload.userId) {
    throw new AppError("Invalid or expired refresh token.", 401);
  }

  const user = await prisma.users.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      refresh_token: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!user || !user.refresh_token) {
    throw new AppError("Invalid or expired refresh token.", 401);
  }

  const tokenMatches = await compareToken(token, user.refresh_token);

  if (!tokenMatches) {
    throw new AppError("Invalid or expired refresh token.", 401);
  }

  const tokenPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
  };

  const accessToken = generateAccessToken(tokenPayload);
  const newRefreshToken = generateRefreshToken({
    userId: user.id,
  });

  await prisma.users.update({
    where: { id: user.id },
    data: {
      refresh_token: await hashToken(newRefreshToken),
    },
  });

  res.status(200).json({
    success: true,
    data: {
      user: serializeUser(user),
      accessToken,
      refreshToken: newRefreshToken,
    },
  });
}

export async function getProfile(req, res) {
  const userId = getAuthenticatedUserId(req);

  const user = await prisma.users.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!user) {
    throw new AppError("User does not exist.", 404);
  }

  res.status(200).json({
    success: true,
    data: {
      user,
    },
  });
}

export async function updateProfile(req, res) {
  const userId = getAuthenticatedUserId(req);
  const { name } = req.body;
  const currentUser = await prisma.users.findUnique({
    where: { id: userId },
    select: { id: true },
  });

  if (!currentUser) {
    throw new AppError("User does not exist.", 404);
  }

  const user = await prisma.users.update({
    where: { id: userId },
    data: {
      ...(name ? { name } : {}),
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  res.status(200).json({
    success: true,
    message: "Profile updated successfully.",
    data: {
      user,
    },
  });
}

function buildPaddleItem(plan) {
  if (!plan.paddlePriceId?.startsWith("pri_")) {
    throw new AppError(
      "Plan does not have a Paddle price ID configured. Set paddlePriceId in the plans table.",
      400
    );
  }
  return { priceId: plan.paddlePriceId, quantity: 1 };
}

function addMonths(date, months) {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

function unixToDate(timestamp) {
  return Number.isFinite(timestamp) ? new Date(timestamp * 1000) : null;
}

async function getSubscriptionPeriod(transaction) {
  if (!transaction.subscriptionId) {
    return {
      startDate: new Date(),
      expirationDate: addMonths(new Date(), 1),
    };
  }

  const subscription = await getPaddleClient().subscriptions.get(
    transaction.subscriptionId
  );

  const startDate = subscription.currentBillingPeriod?.startsAt
    ? new Date(subscription.currentBillingPeriod.startsAt)
    : new Date();
  const expirationDate = subscription.currentBillingPeriod?.endsAt
    ? new Date(subscription.currentBillingPeriod.endsAt)
    : addMonths(startDate, 1);

  return { startDate, expirationDate };
}

async function storeSuccessfulCheckout(transaction) {
  const userId = transaction.customData?.userId;
  const planId = transaction.customData?.planId;

  if (!userId || !planId) {
    throw new AppError(
      "Paddle transaction is missing user or plan metadata.",
      400
    );
  }

  if (!transaction.subscriptionId) {
    return;
  }

  if (transaction.status !== "completed") {
    return;
  }

  const [user, plan] = await Promise.all([
    prisma.users.findUnique({
      where: { id: userId },
      select: { id: true },
    }),
    prisma.plans.findUnique({
      where: { id: planId },
      select: { id: true },
    }),
  ]);

  if (!user || !plan) {
    throw new AppError(
      "Paddle transaction references an unknown user or plan.",
      400
    );
  }

  const { startDate, expirationDate } = await getSubscriptionPeriod(transaction);

  await prisma.$transaction(async (tx) => {
    const existingPayment = await tx.payments.findUnique({
      where: { id: transaction.id },
      select: { id: true },
    });

    if (existingPayment) {
      return;
    }

    const activePaidSubscriptions = await tx.subscriptions.findMany({
      where: {
        userId,
        status: "ACTIVE",
        plan: {
          plan: {
            not: "FREE",
          },
        },
      },
      select: {
        id: true,
      },
    });

    if (activePaidSubscriptions.length > 0) {
      await tx.subscriptions.updateMany({
        where: {
          id: {
            in: activePaidSubscriptions.map((subscription) => subscription.id),
          },
        },
        data: {
          status: "EXPIRED",
          expirationDate: new Date(),
        },
      });
    }

    await tx.subscriptions.create({
      data: {
        userId,
        planId,
        startDate,
        expirationDate,
        status: "ACTIVE",
      },
    });

    await tx.payments.create({
      data: {
        id: transaction.id,
        userId,
        amount: Math.round(Number(transaction.details?.totals?.grandTotal ?? 0) / 100),
        status: "paid",
      },
    });
  });
}

export async function createCheckoutSession(req, res, next) {
  const { planId } = req.body;
  const { userId } = decodeAccessToken(req);
  const { plan: currentPlan } = await getPlan(req);

  if (String(process.env.FREE_PLAN_ID) === String(planId)) {
    return next(new AppError("you cant subscribe to free plan", 400));
  }

  if (String(currentPlan.id) === String(planId)) {
    return next(new AppError("you are already subscribed to this plan", 400));
  }

  const [user, plan] = await Promise.all([
    prisma.users.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    }),
    prisma.plans.findUnique({
      where: { id: planId },
      select: { id: true, plan: true, price: true, paddlePriceId: true },
    }),
  ]);

  if (!user) {
    throw new AppError("User does not exist.", 404);
  }

  if (!plan) {
    throw new AppError("Plan does not exist.", 404);
  }

  // No checkout.url: Paddle then uses the default payment link set in the
  // dashboard (https://www.compsmooth.site/checkout), and returns it with
  // ?_ptxn=<transaction id> so that page can open this transaction.
  const transaction = await getPaddleClient().transactions.create({
    items: [buildPaddleItem(plan)],
    customData: { userId: user.id, planId: plan.id },
  });

  res.status(201).json({
    success: true,
    data: {
      sessionId: transaction.id,
      url: transaction.checkout.url,
    },
  });
}

export async function paddleWebhook(req, res) {
  const webhookSecret = process.env.paddle_webhook_secret;

  if (!webhookSecret) {
    throw new AppError("paddle_webhook_secret is not configured.", 500);
  }

  const signature = req.headers["paddle-signature"];
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString() : String(req.body ?? "");

  // DEBUG: log every delivery from Paddle. Payloads can include customer
  // details (e.g. email), so remove or reduce this once debugging is done.
  console.log("[paddle-webhook] received", {
    hasSignature: Boolean(signature),
    contentType: req.headers["content-type"],
    bodyLength: rawBody.length,
  });
  console.log("[paddle-webhook] raw body:", rawBody);

  if (!signature) {
    console.warn("[paddle-webhook] rejected: missing Paddle-Signature header");
    throw new AppError("Missing Paddle signature.", 400);
  }

  let event;

  try {
    // unmarshal is async: without await, a bad signature is never caught and
    // event is a Promise (so event.eventType is undefined).
    event = await getPaddleClient().webhooks.unmarshal(rawBody, webhookSecret, signature);
  } catch (error) {
    console.warn("[paddle-webhook] rejected: signature verification failed:", error.message);
    throw new AppError(
      `Webhook signature verification failed: ${error.message}`,
      400
    );
  }

  console.log("[paddle-webhook] verified event", {
    eventId: event.eventId,
    eventType: event.eventType,
    occurredAt: event.occurredAt,
  });
  console.log("[paddle-webhook] event data:", JSON.stringify(event.data, null, 2));

  try {
    switch (event.eventType) {
      case "transaction.completed":
        await storeSuccessfulCheckout(event.data);
        console.log("[paddle-webhook] stored checkout for transaction", event.data?.id);
        break;
      default:
        console.log("[paddle-webhook] ignored event type", event.eventType);
        break;
    }
  } catch (error) {
    console.error("[paddle-webhook] failed to process", event.eventType, event.eventId, error);
    throw error;
  }

  res.status(200).json({ received: true });
}

function getMonthStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

async function getPlan(req) {
  const userId = getAuthenticatedUserId(req);

  const user = await fetchUser({ id: userId });

  if (!user) {
    throw new AppError("User does not exist.", 404);
  }

  if (!user.subscriptions) {
    throw new AppError("User does not have an active plan.", 404);
  }

  return user.subscriptions;
}

export async function getUserPlan(req, res) {
  const userId = req.user?.userId;

  if (!userId) {
    throw new AppError("Authentication token is required.", 401);
  }

  const subscription = await getPlan(req);

  const now = new Date();
  const thisMonthStart = getMonthStart(now);
  const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const usagePeriodStart =
    subscription.plan.plan === "FREE" ? thisMonthStart : subscription.startDate;
  const usageWhere = {
    userId,
    createdAt: {
      gte: usagePeriodStart,
    },
  };

  const [used, propertiesThisMonth, propertiesLastMonth] = await Promise.all([
    prisma.usage_logs.count({ where: usageWhere }),
    prisma.userProperties.count({
      where: {
        userId,
        createdAt: {
          gte: thisMonthStart,
          lt: nextMonthStart,
        },
      },
    }),
    prisma.userProperties.count({
      where: {
        userId,
        createdAt: {
          gte: previousMonthStart,
          lt: thisMonthStart,
        },
      },
    }),
  ]);

  const limit = subscription.plan.monthly_request_limit;

  res.status(200).json({
    success: true,
    data: {
      plan: {
        id: subscription.plan.id,
        name: subscription.plan.plan,
        startDate: subscription.startDate,
        expirationDate: subscription.expirationDate,
      },
      usage: {
        used,
        limit,
        remaining: Math.max(limit - used, 0),
        periodStart: usagePeriodStart,
      },
      propertiesRan: {
        thisMonth: propertiesThisMonth,
        lastMonth: propertiesLastMonth,
      },
    },
  });
}
