import { fillRate, planDeliveryNotes, sumLoad } from './mission-capacity';

describe('mission capacity', () => {
  const capacity = { weight: 1000, volume: 10 };

  describe('planDeliveryNotes', () => {
    it('should take every note when they all fit in the remaining space', () => {
      const plan = planDeliveryNotes(
        [{ id: 1, weight: 300, volume: 3 }, { id: 2, weight: 200, volume: 2 }],
        capacity,
        { weight: 400, volume: 4 },
      );

      expect(plan).toEqual({
        fittingIds: [1, 2],
        rejectedIds: [],
        remaining: { weight: 600, volume: 6 },
        requested: { weight: 500, volume: 5 },
      });
    });

    it('should accept a note that fills the vehicle exactly', () => {
      const plan = planDeliveryNotes([{ id: 1, weight: 600, volume: 6 }], capacity, { weight: 400, volume: 4 });

      expect(plan.fittingIds).toEqual([1]);
    });

    it('should keep, in selection order, the notes that still fit and reject the others', () => {
      const plan = planDeliveryNotes(
        [
          { id: 1, weight: 400, volume: 1 },
          { id: 2, weight: 500, volume: 1 }, // 900 kg > 800 kg restants
          { id: 3, weight: 300, volume: 1 }, // 700 kg : tient encore
        ],
        capacity,
        { weight: 200, volume: 0 },
      );

      expect(plan.fittingIds).toEqual([1, 3]);
      expect(plan.rejectedIds).toEqual([2]);
    });

    it('should reject a note that fits in weight but not in volume', () => {
      const plan = planDeliveryNotes([{ id: 1, weight: 10, volume: 7 }], capacity, { weight: 0, volume: 4 });

      expect(plan.fittingIds).toEqual([]);
      expect(plan.rejectedIds).toEqual([1]);
    });

    it('should reject everything when the vehicle is already full', () => {
      const plan = planDeliveryNotes([{ id: 1, weight: 1, volume: 0 }], capacity, { weight: 1000, volume: 10 });

      expect(plan).toMatchObject({ fittingIds: [], rejectedIds: [1], remaining: { weight: 0, volume: 0 } });
    });

    it('should count a note without weight or volume (null) as 0', () => {
      const plan = planDeliveryNotes([{ id: 1, weight: null, volume: null }], capacity, { weight: 1000, volume: 10 });

      expect(plan.fittingIds).toEqual([1]);
      expect(plan.requested).toEqual({ weight: 0, volume: 0 });
    });

    it('should not limit a dimension whose capacity is unknown', () => {
      const plan = planDeliveryNotes(
        [{ id: 1, weight: 50000, volume: 1 }],
        { weight: null, volume: 10 },
        { weight: 0, volume: 0 },
      );

      expect(plan.fittingIds).toEqual([1]);
      expect(plan.remaining).toEqual({ weight: null, volume: 10 });
    });

    it('should not be fooled by floating point sums (0.1 + 0.2 m³ in 0.3 m³)', () => {
      const plan = planDeliveryNotes(
        [{ id: 1, weight: 0, volume: 0.1 }, { id: 2, weight: 0, volume: 0.2 }],
        { weight: null, volume: 0.3 },
        { weight: 0, volume: 0 },
      );

      expect(plan.fittingIds).toEqual([1, 2]);
    });

    it('should return empty lists for an empty selection', () => {
      expect(planDeliveryNotes([], capacity, { weight: 0, volume: 0 })).toMatchObject({ fittingIds: [], rejectedIds: [] });
    });
  });

  describe('sumLoad', () => {
    it('should ignore null and negative values', () => {
      expect(sumLoad([{ weight: 10.5, volume: null }, { weight: -3, volume: 0.25 }])).toEqual({ weight: 10.5, volume: 0.25 });
    });
  });

  describe('fillRate', () => {
    it('should use the most filled dimension', () => {
      expect(fillRate({ weight: 250, volume: 8 }, capacity)).toBe(80);
    });

    it('should be 0 when no capacity is known', () => {
      expect(fillRate({ weight: 250, volume: 8 }, { weight: null, volume: null })).toBe(0);
    });

    it('should never exceed 100', () => {
      expect(fillRate({ weight: 1200, volume: 0 }, capacity)).toBe(100);
    });
  });
});
