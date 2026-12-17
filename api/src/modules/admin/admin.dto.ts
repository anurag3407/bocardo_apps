import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { InsightSchema } from './admin-analytics.dto';
import { CouponSchema } from '../promotions/coupons.controller';
import {
  CustomerOrderSchema,
  DispatchStatusSchema,
  OrderStatusSchema,
  OrderSummarySchema,
} from '../orders/orders.dto';

const Page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });
const CursorFields = {
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
};

// ── Overview & live ops ────────────────────────────────────────────────────
export class CityQueryDto extends createZodDto(z.object({ cityId: z.uuid().optional() })) {}

export class OverviewDto extends createZodDto(
  z.object({
    activeByStatus: z.record(z.string(), z.number().int()),
    ordersToday: z.number().int(),
    deliveredToday: z.number().int(),
    cancelledToday: z.number().int(),
    gmvTodayPaise: z.number().int(),
    avgDeliveryMinutesToday: z.number().nullable(),
    ridersOnline: z.number().int(),
    ridersBusy: z.number().int(),
    restaurantsOpen: z.number().int(),
    dispatchFailed: z.number().int(),
    pendingRestaurants: z.number().int(),
    pendingRiders: z.number().int(),
    openTickets: z.number().int(),
    /** SMS fraud monitoring: OTPs actually sent vs requests blocked for lacking a verified ticket. */
    otpSentLastHour: z.number().int(),
    otpBlockedLastHour: z.number().int(),
  }),
) {}

export class LiveMapDto extends createZodDto(
  z.object({
    orders: z.array(
      z.object({
        id: z.string(),
        shortCode: z.string(),
        status: OrderStatusSchema,
        dispatchStatus: DispatchStatusSchema,
        pickup: z.object({ lat: z.number(), lng: z.number() }),
        drop: z.object({ lat: z.number(), lng: z.number() }),
        riderId: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
    riders: z.array(
      z.object({
        id: z.string(),
        name: z.string().nullable(),
        lat: z.number(),
        lng: z.number(),
        busy: z.boolean(),
        lastSeenAt: z.string().nullable(),
      }),
    ),
  }),
) {}

// ── Orders ─────────────────────────────────────────────────────────────────
export class AdminOrdersQueryDto extends createZodDto(
  z.object({
    ...CursorFields,
    status: z
      .enum(['active', 'all', 'delivered', 'cancelled', 'failed_dispatch'])
      .default('active'),
    q: z.string().trim().max(40).optional().describe('Order code or customer phone'),
    restaurantId: z.uuid().optional(),
    riderId: z.uuid().optional(),
    cityId: z.uuid().optional(),
  }),
) {}

export const AdminOrderRowSchema = OrderSummarySchema.extend({
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  riderName: z.string().nullable(),
}).meta({ id: 'AdminOrderRow' });

export class AdminOrderPageDto extends createZodDto(Page(AdminOrderRowSchema)) {}

export class AdminOrderDetailDto extends createZodDto(
  CustomerOrderSchema.extend({
    customer: z.object({
      id: z.string(),
      name: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    events: z.array(
      z.object({
        id: z.number().int(),
        event: z.string(),
        actorType: z.string(),
        actorId: z.string().nullable(),
        metadata: z.record(z.string(), z.unknown()),
        at: z.string(),
      }),
    ),
    payments: z.array(
      z.object({
        id: z.string(),
        provider: z.string(),
        providerOrderId: z.string(),
        providerPaymentId: z.string().nullable(),
        amountPaise: z.number().int(),
        refundedPaise: z.number().int(),
        status: z.string(),
        createdAt: z.string(),
      }),
    ),
    refunds: z.array(
      z.object({
        id: z.string(),
        amountPaise: z.number().int(),
        status: z.string(),
        reason: z.string(),
        attempts: z.number().int(),
        lastError: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
    offers: z.array(
      z.object({
        id: z.string(),
        riderId: z.string(),
        riderName: z.string().nullable(),
        status: z.string(),
        score: z.number(),
        distanceM: z.number().int(),
        payoutPaise: z.number().int(),
        createdAt: z.string(),
      }),
    ),
    calls: z.array(
      z.object({
        id: z.string(),
        callerRole: z.string(),
        calleeRole: z.string(),
        provider: z.string(),
        status: z.string(),
        durationSeconds: z.number().int().nullable(),
        createdAt: z.string(),
      }),
    ),
    deliveryProofLat: z.number().nullable(),
    deliveryProofLng: z.number().nullable(),
  }),
) {}

export class AdminCancelDto extends createZodDto(
  z.object({ reason: z.string().trim().min(3).max(300) }),
) {}
export class AdminRefundDto extends createZodDto(
  z.object({ amountPaise: z.number().int().positive(), reason: z.string().trim().min(3).max(300) }),
) {}
export class ReassignDto extends createZodDto(
  z.object({ reason: z.string().trim().min(3).max(300) }),
) {}

// ── Accounts ───────────────────────────────────────────────────────────────
export class AdminRestaurantsQueryDto extends createZodDto(
  z.object({
    ...CursorFields,
    status: z.enum(['pending', 'active', 'suspended', 'rejected']).optional(),
    q: z.string().trim().max(60).optional(),
  }),
) {}

export const AdminRestaurantSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    status: z.enum(['pending', 'active', 'suspended', 'rejected']),
    isOpen: z.boolean(),
    cuisines: z.array(z.string()),
    addressLine: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable().optional(),
    cityId: z.string(),
    zoneId: z.string().nullable(),
    lat: z.number(),
    lng: z.number(),
    ratingAvg: z.number(),
    ratingCount: z.number().int(),
    commissionBps: z.number().int(),
    deliveryRadiusM: z.number().int(),
    ownerName: z.string().nullable(),
    ownerPhone: z.string().nullable(),
    ownerEmail: z.string().nullable(),
    fssaiLicense: z.string().nullable(),
    fssaiExpiryDate: z.string().nullable(),
    fssaiDocumentPath: z.string().nullable(),
    panNumber: z.string().nullable(),
    panDocumentPath: z.string().nullable(),
    gstin: z.string().nullable(),
    gstDocumentPath: z.string().nullable(),
    legalEntityName: z.string().nullable(),
    bankAccountNumber: z.string().nullable(),
    bankIfsc: z.string().nullable(),
    bankBeneficiaryName: z.string().nullable(),
    bankName: z.string().nullable(),
    bankChequeDocumentPath: z.string().nullable(),
    rejectionReason: z.string().nullable(),
    verifiedAt: z.string().nullable(),
    verifiedBy: z.string().nullable(),
    lastHeartbeatAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'AdminRestaurant' });

export class RestaurantDocumentsDto extends createZodDto(
  z.object({
    fssaiUrl: z.string().nullable(),
    panUrl: z.string().nullable(),
    gstUrl: z.string().nullable(),
    chequeUrl: z.string().nullable(),
  }),
) {}

export class AdminRestaurantPageDto extends createZodDto(Page(AdminRestaurantSchema)) {}
export class AdminRestaurantDto extends createZodDto(AdminRestaurantSchema.clone()) {}
export class RestaurantStatusDto extends createZodDto(
  z.object({
    status: z.enum(['active', 'suspended', 'rejected']),
    reason: z.string().max(300).optional(),
  }),
) {}
export class RestaurantTermsDto extends createZodDto(
  z.object({
    commissionBps: z.number().int().min(0).max(5000).optional(),
    deliveryRadiusM: z.number().int().min(500).max(20000).optional(),
  }),
) {}

export class AdminRidersQueryDto extends createZodDto(
  z.object({
    ...CursorFields,
    kycStatus: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional(),
    online: z
      .preprocess(
        (v) => (typeof v === 'string' ? ['true', '1', 'yes', 'on'].includes(v.toLowerCase()) : v),
        z.boolean(),
      )
      .optional(),
    q: z.string().trim().max(40).optional(),
  }),
) {}

export const AdminRiderSchema = z
  .object({
    id: z.string(),
    name: z.string().nullable(),
    phone: z.string().nullable(),
    vehicleType: z.string(),
    vehicleNumber: z.string().nullable(),
    licenseNumber: z.string().nullable(),
    licenseExpiryDate: z.string().nullable(),
    licenseFrontPath: z.string().nullable(),
    licenseBackPath: z.string().nullable(),
    rcNumber: z.string().nullable(),
    rcDocumentPath: z.string().nullable(),
    insurancePolicyNumber: z.string().nullable(),
    insuranceExpiryDate: z.string().nullable(),
    dob: z.string().nullable(),
    gender: z.string().nullable(),
    currentAddress: z.string().nullable(),
    emergencyContactName: z.string().nullable(),
    emergencyContactPhone: z.string().nullable(),
    emergencyContactRelation: z.string().nullable(),
    aadhaarNumber: z.string().nullable(),
    aadhaarFrontPath: z.string().nullable(),
    aadhaarBackPath: z.string().nullable(),
    panNumber: z.string().nullable(),
    panCardPath: z.string().nullable(),
    bankAccountNumber: z.string().nullable(),
    bankIfsc: z.string().nullable(),
    bankBeneficiaryName: z.string().nullable(),
    bankName: z.string().nullable(),
    bankChequeDocumentPath: z.string().nullable(),
    rejectionReason: z.string().nullable(),
    verifiedAt: z.string().nullable(),
    verifiedBy: z.string().nullable(),
    kycStatus: z.enum(['pending', 'approved', 'rejected', 'suspended']),
    isOnline: z.boolean(),
    currentOrderId: z.string().nullable(),
    cashInHandPaise: z.number().int(),
    cashLimitPaise: z.number().int(),
    ratingAvg: z.number(),
    acceptanceRate: z.number(),
    flagsCount: z.number().int(),
    lastSeenAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'AdminRider' });

export class RiderDocumentsDto extends createZodDto(
  z.object({
    aadhaarFrontUrl: z.string().nullable(),
    aadhaarBackUrl: z.string().nullable(),
    panCardUrl: z.string().nullable(),
    licenseFrontUrl: z.string().nullable(),
    licenseBackUrl: z.string().nullable(),
    rcDocumentUrl: z.string().nullable(),
    chequeUrl: z.string().nullable(),
  }),
) {}

export class AdminRiderPageDto extends createZodDto(Page(AdminRiderSchema)) {}
export class AdminRiderDto extends createZodDto(AdminRiderSchema.clone()) {}
export class RiderKycDto extends createZodDto(
  z.object({
    status: z.enum(['approved', 'rejected', 'suspended']),
    reason: z.string().max(300).optional(),
  }),
) {}
export class CashDepositDto extends createZodDto(
  z.object({ amountPaise: z.number().int().positive() }),
) {}

export class AdminUsersQueryDto extends createZodDto(
  z.object({ ...CursorFields, q: z.string().trim().max(60).optional() }),
) {}
export const AdminUserSchema = z
  .object({
    id: z.string(),
    fullName: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    roles: z.array(z.string()),
    adminRole: z.string().nullable(),
    isBlocked: z.boolean(),
    orderCount: z.number().int(),
    createdAt: z.string(),
  })
  .meta({ id: 'AdminUser' });
export class AdminUserPageDto extends createZodDto(Page(AdminUserSchema)) {}
export class BlockUserDto extends createZodDto(
  z.object({ blocked: z.boolean(), reason: z.string().max(300).optional() }),
) {}
export const AdminRoleSchema = z
  .enum(['super_admin', 'ops', 'onboarding', 'support', 'finance', 'viewer'])
  .meta({ id: 'AdminRoleKey' });
export class GrantAdminDto extends createZodDto(
  z.object({
    userId: z.uuid().optional(),
    email: z.email().optional(),
    phone: z.string().optional(),
    adminRole: AdminRoleSchema.nullable(),
  }),
) {}
export class InviteAdminDto extends createZodDto(
  z.object({
    email: z.email(),
    fullName: z.string().trim().min(2).max(80),
    adminRole: AdminRoleSchema,
  }),
) {}
export class InviteAdminResultDto extends createZodDto(
  z.object({
    userId: z.string(),
    adminRole: AdminRoleSchema,
    /** Only when a new login was created: shown once, the invitee must change it after signing in. */
    temporaryPassword: z.string().nullable(),
  }),
) {}
export const AdminAccountSchema = z
  .object({
    id: z.string(),
    fullName: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    adminRole: AdminRoleSchema,
    lastSignInAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'AdminAccount' });
export class AdminAccountListDto extends createZodDto(z.array(AdminAccountSchema)) {}

export class AccessMatrixDto extends createZodDto(
  z.object({
    me: z.object({
      userId: z.string(),
      role: AdminRoleSchema.nullable(),
      permissions: z.array(z.string()),
    }),
    roles: z.array(
      z.object({
        key: AdminRoleSchema,
        label: z.string(),
        description: z.string(),
        permissions: z.array(z.string()),
      }),
    ),
    permissions: z.array(z.object({ key: z.string(), group: z.string(), description: z.string() })),
  }),
) {}

// ── Approvals inbox ────────────────────────────────────────────────────────
export const ApprovalItemSchema = z
  .object({
    kind: z.enum(['restaurant', 'rider']),
    id: z.string(),
    name: z.string(),
    subtitle: z.string(),
    phone: z.string().nullable(),
    cityName: z.string().nullable(),
    submittedAt: z.string(),
    waitingMinutes: z.number().int(),
    /** Previously rejected and sent back in. */
    resubmitted: z.boolean(),
    /** Documents uploaded out of the ones the review checklist expects. */
    documentsUploaded: z.number().int(),
    documentsExpected: z.number().int(),
  })
  .meta({ id: 'ApprovalItem' });
export class ApprovalsDto extends createZodDto(
  z.object({
    counts: z.object({
      restaurants: z.number().int(),
      riders: z.number().int(),
      tickets: z.number().int(),
      payoutsPending: z.number().int(),
    }),
    /** Oldest first: the queue is worked FIFO against the review SLA. */
    items: z.array(ApprovalItemSchema),
    slaHours: z.number().int(),
  }),
) {}
export class ApprovalsQueryDto extends createZodDto(
  z.object({
    kind: z.enum(['restaurant', 'rider']).optional(),
    cityId: z.uuid().optional(),
  }),
) {}

// ── Analytics ──────────────────────────────────────────────────────────────
export class AnalyticsQueryDto extends createZodDto(
  z.object({
    cityId: z.uuid().optional(),
    days: z.coerce
      .number()
      .int()
      .refine((d) => [7, 14, 30, 90].includes(d))
      .default(14),
  }),
) {}
export class AnalyticsDto extends createZodDto(
  z.object({
    days: z.number().int(),
    totals: z.object({
      orders: z.number().int(),
      delivered: z.number().int(),
      cancelled: z.number().int(),
      gmvPaise: z.number().int(),
      aovPaise: z.number().int(),
      discountPaise: z.number().int(),
      platformRevenuePaise: z.number().int(),
      cancellationRate: z.number(),
      avgDeliveryMinutes: z.number().nullable(),
      activeCustomers: z.number().int(),
      newCustomers: z.number().int(),
      repeatCustomerRate: z.number(),
      onlineShare: z.number(),
    }),
    /** Same metrics for the period before, cut at the same time of day, for deltas. */
    previous: z.object({
      orders: z.number().int(),
      delivered: z.number().int(),
      gmvPaise: z.number().int(),
      aovPaise: z.number().int(),
      cancellationRate: z.number(),
      platformRevenuePaise: z.number().int(),
      discountPaise: z.number().int(),
      avgDeliveryMinutes: z.number().nullable(),
      activeCustomers: z.number().int(),
      newCustomers: z.number().int(),
      repeatCustomerRate: z.number(),
    }),
    /** The previous period day by day, aligned index-for-index with `daily`. */
    previousDaily: z.array(z.object({ orders: z.number().int(), gmvPaise: z.number().int() })),
    /** Orders by IST weekday (0 = Monday) × hour. */
    weekHour: z.array(z.array(z.number().int()).length(24)).length(7),
    paymentMix: z.object({
      online: z.number().int(),
      cod: z.number().int(),
      /** Online checkouts that never got paid (excluded from every other number). */
      paymentFailed: z.number().int(),
    }),
    /** Report cutoff. Earnings are for reconciled deliveries only, before refunds. */
    asOf: z.string(),
    costs: z.object({
      settledDeliveries: z.number().int().nonnegative(),
      previousSettledDeliveries: z.number().int().nonnegative(),
      deliveredRefundPaise: z.number().int().nonnegative(),
      otherRefundPaise: z.number().int().nonnegative(),
      pendingRefundPaise: z.number().int().nonnegative(),
      failedRefundCount: z.number().int().nonnegative(),
    }),
    /** Billed breakdown and recorded shares. These are not profit or bank payouts. */
    revenue: z.object({
      itemTotalPaise: z.number().int(),
      deliveryFeePaise: z.number().int(),
      platformFeePaise: z.number().int(),
      packagingFeePaise: z.number().int(),
      taxPaise: z.number().int(),
      tipPaise: z.number().int(),
      discountPaise: z.number().int(),
      restaurantEarningsPaise: z.number().int(),
      riderEarningsPaise: z.number().int(),
      platformEarningsPaise: z.number().int(),
    }),
    insights: z.array(InsightSchema),
    daily: z.array(
      z.object({
        date: z.string(),
        orders: z.number().int(),
        delivered: z.number().int(),
        cancelled: z.number().int(),
        gmvPaise: z.number().int(),
      }),
    ),
    hourly: z.array(z.number().int()).length(24),
    topRestaurants: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        orders: z.number().int(),
        gmvPaise: z.number().int(),
        ratingAvg: z.number(),
      }),
    ),
    topDishes: z.array(
      z.object({ name: z.string(), restaurantName: z.string(), quantity: z.number().int() }),
    ),
    cancellationReasons: z.array(z.object({ reason: z.string(), count: z.number().int() })),
  }),
) {}

// ── Geography ──────────────────────────────────────────────────────────────
export const GeoJsonPolygon = z
  .object({
    type: z.literal('Polygon'),
    coordinates: z
      .array(z.array(z.array(z.number()).length(2)).min(4))
      .min(1)
      .describe('[lng, lat] rings; first ring is the boundary, closed'),
  })
  .meta({ id: 'GeoJsonPolygon' });

export const CitySchema = z
  .object({ id: z.string(), name: z.string(), timezone: z.string(), isActive: z.boolean() })
  .meta({ id: 'City' });
export class CityListDto extends createZodDto(z.array(CitySchema)) {}
export class CreateCityDto extends createZodDto(
  z.object({
    name: z.string().trim().min(2).max(60),
    timezone: z.string().default('Asia/Kolkata'),
  }),
) {}
export class UpdateCityDto extends createZodDto(
  z.object({
    name: z.string().trim().min(2).max(60).optional(),
    timezone: z.string().trim().min(1).max(60).optional(),
    isActive: z.boolean().optional(),
  }),
) {}

const ZoneFields = z.object({
  name: z.string().trim().min(2).max(60),
  boundary: GeoJsonPolygon,
  isActive: z.boolean().default(true),
  deliveryBaseFeePaise: z.number().int().min(0).default(2500),
  deliveryBaseKm: z.number().min(0).max(20).default(2),
  deliveryPerKmPaise: z.number().int().min(0).default(800),
  platformFeePaise: z.number().int().min(0).default(500),
  freeDeliveryAbovePaise: z.number().int().min(0).nullable().default(null),
  surgeMultiplier: z.number().min(1).max(3).default(1),
  rainMode: z.boolean().default(false),
});
export class CreateZoneDto extends createZodDto(ZoneFields.extend({ cityId: z.uuid() })) {}
export class UpdateZoneDto extends createZodDto(ZoneFields.partial()) {}

export const ZoneSchema = z
  .object({
    id: z.string(),
    cityId: z.string(),
    name: z.string(),
    boundary: GeoJsonPolygon,
    isActive: z.boolean(),
    deliveryBaseFeePaise: z.number().int(),
    deliveryBaseKm: z.number(),
    deliveryPerKmPaise: z.number().int(),
    platformFeePaise: z.number().int(),
    freeDeliveryAbovePaise: z.number().int().nullable(),
    surgeMultiplier: z.number(),
    rainMode: z.boolean(),
  })
  .meta({ id: 'Zone' });
export class ZoneDto extends createZodDto(ZoneSchema.clone()) {}
export class ZoneListDto extends createZodDto(z.array(ZoneSchema)) {}

// ── Commerce ───────────────────────────────────────────────────────────────
const CouponFieldsBase = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .transform((s) => s.toUpperCase()),
  description: z.string().max(200).nullish(),
  discountType: z.enum(['percent', 'flat']),
  discountValue: z.number().int().positive(),
  maxDiscountPaise: z.number().int().positive().nullish(),
  minOrderPaise: z.number().int().min(0).default(0),
  validFrom: z.iso.datetime().optional(),
  validUntil: z.iso.datetime().nullish(),
  maxUses: z.number().int().positive().nullish(),
  perUserLimit: z.number().int().min(1).default(1),
  firstOrderOnly: z.boolean().default(false),
  restaurantId: z.uuid().nullish(),
  isActive: z.boolean().default(true),
});

const validateCoupon = (
  c: {
    discountType?: 'percent' | 'flat';
    discountValue?: number;
    validFrom?: string;
    validUntil?: string | null;
  },
  ctx: z.RefinementCtx,
) => {
  if (c.discountType === 'percent' && c.discountValue !== undefined && c.discountValue > 100) {
    ctx.addIssue({
      code: 'custom',
      path: ['discountValue'],
      message: 'a percentage discount cannot exceed 100',
    });
  }
  if (c.validFrom && c.validUntil && new Date(c.validUntil) <= new Date(c.validFrom)) {
    ctx.addIssue({
      code: 'custom',
      path: ['validUntil'],
      message: 'validUntil must be after validFrom',
    });
  }
};

export const CouponFields = CouponFieldsBase.superRefine(validateCoupon);
export class CreateCouponDto extends createZodDto(CouponFields) {}
export class UpdateCouponDto extends createZodDto(
  CouponFieldsBase.omit({ code: true }).partial().superRefine(validateCoupon),
) {}
export const AdminCouponSchema = CouponSchema.extend({
  usedCount: z.number().int(),
  maxUses: z.number().int().nullable(),
  perUserLimit: z.number().int(),
  isActive: z.boolean(),
  validFrom: z.string(),
}).meta({ id: 'AdminCoupon' });
export class AdminCouponListDto extends createZodDto(z.array(AdminCouponSchema)) {}
export class AdminCouponDto extends createZodDto(AdminCouponSchema.clone()) {}

export const PayoutSchema = z
  .object({
    id: z.string(),
    accountType: z.enum(['restaurant', 'rider']),
    accountId: z.string(),
    accountName: z.string().nullable(),
    amountPaise: z.number().int(),
    status: z.enum(['pending', 'processing', 'paid', 'failed']),
    providerRef: z.string().nullable(),
    periodEnd: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: 'Payout' });
export class PayoutPageDto extends createZodDto(Page(PayoutSchema)) {}
export class PayoutsQueryDto extends createZodDto(
  z.object({
    ...CursorFields,
    status: z.enum(['pending', 'processing', 'paid', 'failed']).optional(),
  }),
) {}
export class RunPayoutsResultDto extends createZodDto(z.object({ created: z.number().int() })) {}
export class MarkPaidDto extends createZodDto(
  z.object({ providerRef: z.string().trim().min(3).max(100) }),
) {}

export class TicketsQueryDto extends createZodDto(
  z.object({
    ...CursorFields,
    status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
  }),
) {}
export class UpdateTicketDto extends createZodDto(
  z.object({
    status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
    resolution: z.string().trim().max(2000).optional(),
    assignToMe: z.boolean().optional(),
    refundPaise: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Issues a refund on the linked order'),
  }),
) {}

export class AuditQueryDto extends createZodDto(
  z.object({ ...CursorFields, entityType: z.string().optional(), entityId: z.string().optional() }),
) {}
export const AuditLogSchema = z
  .object({
    id: z.number().int(),
    actorId: z.string().nullable(),
    actorName: z.string().nullable(),
    action: z.string(),
    entityType: z.string(),
    entityId: z.string().nullable(),
    before: z.unknown(),
    after: z.unknown(),
    createdAt: z.string(),
  })
  .meta({ id: 'AuditLog' });
export class AuditPageDto extends createZodDto(Page(AuditLogSchema)) {}

export class AppConfigEntryDto extends createZodDto(
  z.object({ key: z.string(), value: z.unknown(), updatedAt: z.string() }),
) {}
export class AppConfigListDto extends createZodDto(
  z.array(z.object({ key: z.string(), value: z.unknown(), updatedAt: z.string() })),
) {}
export class SetAppConfigDto extends createZodDto(z.object({ value: z.unknown() })) {}
