import { Router } from "express";
import asyncWrapper from "../../middlewares/asyncWrapper.js";
import validate from "../../middlewares/validate.js";
import {
  changePassword,
  createCheckoutSession,
  getProfile,
  getUserPlan,
  login,
  refreshToken,
  register,
  resetPassword,
  updateProfile,
} from "./user.service.js";
import {
  changePasswordSchema,
  createCheckoutSessionSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
} from "./user.validation.js";
import authorize from "../../middlewares/authorize.js";
import { checkSignupEmailAvailability } from "./user.middleware.js";
const router = Router();

router.post(
  "/signup",
  validate(registerSchema),
  asyncWrapper(checkSignupEmailAvailability),
  asyncWrapper(register)
);
router.post(
  "/reset-password",
  validate(resetPasswordSchema),
  asyncWrapper(resetPassword)
);
router.patch(
  "/change-password",
  authorize(["USER"]),
  validate(changePasswordSchema),
  asyncWrapper(changePassword)
);
router.post("/login", validate(loginSchema), asyncWrapper(login));
router.post(
  "/create-checkout-session",
  authorize(["USER"]),
  validate(createCheckoutSessionSchema),
  asyncWrapper(createCheckoutSession)
);
router.post(
  "/refresh-token",
  validate(refreshTokenSchema),
  asyncWrapper(refreshToken)
);
router.get("/profile", authorize(["USER"]), asyncWrapper(getProfile));
router.patch(
  "/profile",
  authorize(["USER"]),
  validate(updateProfileSchema),
  asyncWrapper(updateProfile)
);
router.get("/plan", authorize(["USER"]), asyncWrapper(getUserPlan));
export default router;
