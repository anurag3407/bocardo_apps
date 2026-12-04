import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Deep-dive analytics for the console: operations (speed, SLA, dispatch, zones), partners
 * (restaurant + rider scorecards) and customers (cohorts, frequency, coupons). All share the
 * `days` + `cityId` window of `GET /admin/analytics`.
 */

export const InsightSchema = z
  .object({
    tone: z.enum(['good', 'warning', 'bad', 'info']),
    title: z.string(),
    detail: z.string(),
    /** Console route that explains the insight, when there is one. */
    href: z.string().nullable(),
  })
  .meta({ id: 'Insight' });
export type Insight = z.infer<typeof InsightSchema>;

const minutes = z.number().nullable().describe('Minutes, one decimal; null when no data');
const rate = z.number().describe('0..1');

const StageTimes = z.object({
  p50: minutes,
  p90: minutes,
});

export class OpsAnalyticsDto extends createZodDto(
  z.object({
    days: z.number().int(),
    /** Orders that reached each stage, in pipeline order. */
    funnel: z.array(z.object({ stage: z.string(), label: z.string(), orders: z.number().int() })),
    stages: z.object({
      accept: StageTimes,
      prep: StageTimes,
      pickupWait: StageTimes,
      ride: StageTimes,
      total: StageTimes,
    }),
    sla: z.object({
      deliveredWithEta: z.number().int(),
      onTimeRate: rate,
      lateP90Minutes: minutes,
      prepOverrunRate: rate.describe('Share of orders whose prep exceeded the promised prep time'),
    }),
    dispatch: z.object({
      offers: z.number().int(),
      accepted: z.number().int(),
      rejected: z.number().int(),
      expired: z.number().int(),
      acceptanceRate: rate,
      offersPerAssignedOrder: z.number().nullable(),
      timeToAssignP50Minutes: minutes,
      failedOrders: z.number().int(),
    }),
    daily: z.array(
      z.object({
        date: z.string(),
        deliveredP50Minutes: minutes,
        onTimeRate: rate.nullable(),
        cancellationRate: rate.nullable(),
      }),
    ),
    cancelledBy: z.array(z.object({ actor: z.string(), count: z.number().int() })),
    /** Where in the pipeline orders were lost. */
    cancelledAtStage: z.array(z.object({ stage: z.string(), count: z.number().int() })),
    zones: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        orders: z.number().int(),
        gmvPaise: z.number().int(),
        aovPaise: z.number().int(),
        cancellationRate: rate,
        deliveredP50Minutes: minutes,
        onTimeRate: rate.nullable(),
      }),
    ),
    distance: z.array(
      z.object({
        bucket: z.string(),
        orders: z.number().int(),
        deliveredP50Minutes: minutes,
        onTimeRate: rate.nullable(),
      }),
    ),
    insights: z.array(InsightSchema),
  }),
) {}

export class PartnerAnalyticsDto extends createZodDto(
  z.object({
    days: z.number().int(),
    supply: z.object({
      restaurantsLive: z.number().int(),
      restaurantsWithOrders: z.number().int(),
      ridersApproved: z.number().int(),
      ridersActive: z.number().int(),
      deliveriesPerActiveRiderPerDay: z.number().nullable(),
    }),
    restaurants: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        cityName: z.string().nullable(),
        orders: z.number().int(),
        delivered: z.number().int(),
        gmvPaise: z.number().int(),
        platformRevenuePaise: z.number().int(),
        acceptanceRate: rate,
        rejected: z.number().int(),
        cancellationRate: rate,
        acceptP50Seconds: z.number().nullable(),
        prepP50Minutes: minutes,
        prepOverrunRate: rate,
        rating: z.number().nullable(),
        ratings: z.number().int(),
        flags: z.array(z.string()),
      }),
    ),
    riders: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        vehicleType: z.string(),
        deliveries: z.number().int(),
        earningsPaise: z.number().int(),
        offers: z.number().int(),
        offerAcceptanceRate: rate.nullable(),
        rideP50Minutes: minutes,
        onTimeRate: rate.nullable(),
        rating: z.number().nullable(),
        ratings: z.number().int(),
        flags: z.array(z.string()),
      }),
    ),
    ratingDistribution: z.object({
      restaurant: z.array(z.number().int()).length(5),
      rider: z.array(z.number().int()).length(5),
    }),
    insights: z.array(InsightSchema),
  }),
) {}

export class CustomerAnalyticsDto extends createZodDto(
  z.object({
    days: z.number().int(),
    /** Weekly cohorts by first order (IST weeks, Monday start), newest last. */
    cohorts: z.array(
      z.object({
        week: z.string(),
        customers: z.number().int(),
        /** Share of the cohort ordering in week 0, 1, 2… after their first order. */
        retention: z.array(rate),
      }),
    ),
    daily: z.array(
      z.object({
        date: z.string(),
        newCustomers: z.number().int(),
        returningCustomers: z.number().int(),
        signups: z.number().int(),
      }),
    ),
    frequency: z.array(z.object({ bucket: z.string(), customers: z.number().int() })),
    lifetime: z.object({
      customers: z.number().int(),
      repeatRate: rate.describe('Customers with 2+ delivered orders, all time'),
      ordersPerCustomer: z.number().nullable(),
      gmvPerCustomerPaise: z.number().int(),
      daysToSecondOrderP50: z.number().nullable(),
    }),
    signups: z.object({
      total: z.number().int(),
      ordered: z.number().int(),
      conversionRate: rate,
    }),
    coupons: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        redemptions: z.number().int(),
        discountPaise: z.number().int(),
        gmvPaise: z.number().int(),
        newCustomerShare: rate,
      }),
    ),
    insights: z.array(InsightSchema),
  }),
) {}
