import { Router } from "express";
import asyncWrapper from "../../middlewares/asyncWrapper.js";
import { getPlans } from "./plans.service.js";

const router=Router()

router.get('/', asyncWrapper(getPlans))

export default router
