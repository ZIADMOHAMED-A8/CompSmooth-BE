
import { prisma } from "../../lib/prisma.ts";
import { AppError } from "../../utils/AppError.js";

const FAST_API_TIMEOUT_MS = 95_000;
const MAX_FAST_API_RESPONSE_BYTES = 1_000_000;

function getFastApiBaseUrl() {
  const baseUrl = process.env.FAST_API_BACKEND_URL;

  if (!baseUrl) {
    throw new AppError("Property search is temporarily unavailable.", 503);
  }

  return baseUrl.trim().replace(/\/$/, "");
}

function getFastApiKey() {
  const apiKey = process.env.FAST_API_BACKEND_API_KEY;

  if (!apiKey) {
    throw new AppError("Property search is temporarily unavailable.", 503);
  }

  return apiKey;
}

const COMPS_ERROR_MAP = {
  SUBJECT_NOT_FOUND:   { message: "Property not found. Please verify the address and try again.", status: 404 },
  NO_COMPS:            { message: "No comparable sales were found for this property.", status: 422 },
  NON_DISCLOSURE_AREA: { message: "Sale prices are not publicly disclosed in this state.", status: 422 },
  SUBJECT_INCOMPLETE:  { message: "This property is missing data needed to run comps.", status: 422 },
  TIMEOUT:             { message: "Property search timed out. Please try again.", status: 504 },
  BUSY:                { message: "Service is busy. Please try again shortly.", status: 503 },
  DATA_SOURCE_ERROR:   { message: "Property data is temporarily unavailable. Please try again.", status: 503 },
};

async function requestComps(input) {
  // Aggregate all cost fields into repairs — buying/holding/selling costs reduce
  // the same MAO budget as repair costs; the engine has a single repairs field.
  const { buying_costs = 0, holding_costs = 0, selling_costs = 0, ...compsInput } = input;
  const payload = {
    ...compsInput,
    repairs: (compsInput.repairs ?? 0) + buying_costs + holding_costs + selling_costs,
  };

  let response;

  try {
    response = await fetch(`${getFastApiBaseUrl()}/comps`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": getFastApiKey(),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FAST_API_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new AppError(
        "Property search is taking longer than expected. Please try again.",
        504
      );
    }

    throw new AppError(
      "Property search is temporarily unavailable. Please try again shortly.",
      502
    );
  }

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_FAST_API_RESPONSE_BYTES) {
    throw new AppError("We couldn't process the property search result. Please try again.", 502);
  }

  const responseText = await readResponseText(response);
  let data = null;
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new AppError("We couldn't process the property search result. Please try again.", 502);
    }
  }

  if (!response.ok) {
    const mapped = COMPS_ERROR_MAP[data?.detail?.code];
    throw new AppError(
      mapped?.message ?? "We couldn't complete the property search. Please check the address and try again.",
      mapped?.status ?? 502
    );
  }

  return data;
}

async function readResponseText(response) {
  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }

    totalBytes += value.byteLength;
    if (totalBytes > MAX_FAST_API_RESPONSE_BYTES) {
      await reader.cancel();
      throw new AppError("We couldn't process the property search result. Please try again.", 502);
    }

    text += decoder.decode(value, { stream: true });
  }
}

function parseAddressParts(address) {
  const parts = address.split(",").map((part) => part.trim());

  const city = parts.at(-2);
  const stateZip = parts.at(-1) || "";
  const [state, zip] = stateZip.split(/\s+/);

  return {
    city,
    state,
    zip,
  };
}

function toNumber(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    throw new AppError(
      "We couldn't process the property search result. Please try again.",
      502
    );
  }

  return number;
}

function toString(value) {
  if (value === null || value === undefined) {
    throw new AppError(
      "We couldn't process the property search result. Please try again.",
      502
    );
  }

  const string = String(value).trim();

  if (string.length === 0) {
    throw new AppError(
      "We couldn't process the property search result. Please try again.",
      502
    );
  }

  return string;
}

function getRequiredObject(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new AppError(
      "We couldn't process the property search result. Please try again.",
      502
    );
  }

  return value;
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function unwrapCompsResult(compsResult) {
  const result = getRequiredObject(compsResult);

  if (result.subject) {
    return result;
  }

  if (result.data?.comps?.subject) {
    return result.data.comps;
  }

  if (result.data?.subject) {
    return result.data;
  }

  return result;
}

function buildPropertyData(input, compsResult) {
  const result = unwrapCompsResult(compsResult);
  const property = getRequiredObject(result.subject);
  const deal = getRequiredObject(result.deal);
  const address = toString(result.address ?? input.address);
  const addressParts = parseAddressParts(address);
  const mao = firstDefined(
    deal.mao,
    result.mao,
    deal.arv_70,
    result.arv_70
  );

  return {
    propertyId: toString(property.property_id ?? address),
    address,
    city: toString(addressParts.city),
    state: toString(addressParts.state),
    zip: toString(addressParts.zip),
    latitude: toNumber(property.latitude),
    longitude: toNumber(property.longitude),
    beds: Math.round(toNumber(property.beds)),
    baths: toNumber(property.baths),
    sqft: Math.round(toNumber(property.sqft)),
    year_bulit: Math.round(toNumber(property.year_built)),
    mao: Math.round(toNumber(mao)),
    property_type: property.property_class ?? "single_family",
  };
}

export async function runComps(req, res) {
  const userId = req.user?.userId;

  if (!userId) {
    throw new AppError(
      "Authentication token is required.",
      401
    );
  }
  const compsResult = await requestComps(req.body);

  const propertyData = buildPropertyData(
    req.body,
    compsResult
  );

  const property = await createPropertyAndRecordUsage(
    userId,
    req.subscription,
    propertyData
  );

  res.status(201).json({
    success: true,
    data: {
      property,
      comps: compsResult,
    },
  });
}

async function createPropertyAndRecordUsage(userId, subscription, propertyData) {
  if (!subscription?.plan) {
    throw new AppError("User does not have an active plan.", 403);
  }

  const now = new Date();
  const usagePeriodStart =
    subscription.plan.plan === "FREE"
      ? new Date(now.getFullYear(), now.getMonth(), 1)
      : subscription.startDate;

  return prisma.$transaction(async (tx) => {
    // Serialize quota checks per user, so concurrent requests cannot both pass
    // the count and then each create a usage record.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;

    const used = await tx.usage_logs.count({
      where: {
        userId,
        createdAt: { gte: usagePeriodStart },
      },
    });

    if (used >= subscription.plan.monthly_request_limit) {
      throw new AppError("Monthly request limit has been reached.", 429);
    }

    const property = await tx.properties.upsert({
      where: {
        propertyId_provider: {
          propertyId: propertyData.propertyId,
          provider: propertyData.provider ?? "REALTOR",
        },
      },
      update: {
        mao: propertyData.mao,
      },
      create: propertyData,
    });

    await tx.usage_logs.create({
      data: {
        userId,
      },
    });

    await tx.userProperties.upsert({
      where: {
        userId_propertyId: {
          userId,
          propertyId: property.id,
        },
      },
      update: {
        updatedAt: new Date(),
      },
      create: {
        userId,
        propertyId: property.id,
      },
    });

    return property;
  }, {
    isolationLevel: "Serializable",
    maxWait: 10000,
    timeout: 10000,
  });
}

export async function getProperties(req, res) {
  const userId = req.user?.userId;

  if (!userId) {
    throw new AppError("Authentication token is required.", 401);
  }

  const { page, limit } = req.query;
  const where = { userId };

  const [userProperties, total] = await prisma.$transaction([
    prisma.userProperties.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: {
        property: {
          select: {
            mao: true,
            address: true,
            beds: true,
            baths: true,
          },
        },
      },
    }),
    prisma.userProperties.count({ where }),
  ]);

  const totalPages = Math.ceil(total / limit);

  res.status(200).json({
    success: true,
    data: {
      properties: userProperties.map((userProperty) => userProperty.property),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    },
  });
}
