import { Router, type IRouter } from "express";
import healthRouter from "./health";
import smmRouter from "./smm";
import adminRouter from "./admin";
import supportRouter from "./support";
import paymentsRouter from "./payments";
import bizconnectpayRouter from "./bizconnectpay";
import izipayRouter from "./izipay";
import ticketsRouter from "./tickets";
import profileRouter from "./profile";
import referralsRouter from "./referrals";
import authRouter from "./auth";
import afribapayAdminRouter from "./afribapay-admin";
import sabitoRouter from "./sabito";
import adminTwoFactorRouter from "./admin-2fa";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(sabitoRouter);
router.use(smmRouter);
router.use(adminTwoFactorRouter);
router.use(adminRouter);
router.use(afribapayAdminRouter);
router.use(supportRouter);
router.use(paymentsRouter);
router.use(bizconnectpayRouter);
router.use(izipayRouter);
router.use(ticketsRouter);
router.use(profileRouter);
router.use(referralsRouter);

export default router;
