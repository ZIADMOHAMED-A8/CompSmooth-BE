import { prisma } from "../../lib/prisma.ts";

const getPlans = async (req, res) => {
  const plans = await prisma.plans.findMany({
    select: {
      id: true,
      plan: true,
      price: true,
      monthly_request_limit: true,
    },
  });

  res.status(200).json({ success: true, data: { plans } });
};



export {
    getPlans
}
