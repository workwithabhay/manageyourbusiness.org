import { describe, it, expect } from 'vitest';
import { GeolocationUtil } from '../../src/shared/utils/geolocation';
import { AttendanceQrService } from '../../src/modules/attendance/attendanceQr.service';
import { LocationPolicy, LocationVerificationStatus } from '../../src/shared/enums/attendance.enum';
import { AppError, ValidationError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

describe('Unit: Geolocation, Haversine Distance & QR Token Generation', () => {
  describe('1. Haversine Distance Calculation', () => {
    it('returns 0 meters for identical coordinates', () => {
      const distance = GeolocationUtil.calculateDistance(28.6139, 77.209, 28.6139, 77.209);
      expect(distance).toBe(0);
    });

    it('calculates accurate distance between Connaught Place and India Gate in New Delhi (~2.2 km)', () => {
      // Connaught Place: 28.6315° N, 77.2167° E
      // India Gate: 28.6129° N, 77.2295° E
      const distance = GeolocationUtil.calculateDistance(28.6315, 77.2167, 28.6129, 77.2295);
      // Distance is ~2,410 meters (+/- 100 meters)
      expect(distance).toBeGreaterThan(2300);
      expect(distance).toBeLessThan(2550);
    });

    it('calculates distance across equator / prime meridian correctly', () => {
      const distance = GeolocationUtil.calculateDistance(0, 0, 0, 1);
      // 1 degree of longitude along the equator is ~111,195 meters
      expect(distance).toBeGreaterThan(111000);
      expect(distance).toBeLessThan(112000);
    });
  });

  describe('2. Coordinate Validation & Safety', () => {
    it('accepts valid latitude and longitude coordinates', () => {
      expect(GeolocationUtil.validateCoordinates(28.6139, 77.209)).toBe(true);
      expect(GeolocationUtil.validateCoordinates(0, 0)).toBe(true);
      expect(GeolocationUtil.validateCoordinates(-90, -180)).toBe(true);
      expect(GeolocationUtil.validateCoordinates(90, 180)).toBe(true);
    });

    it('rejects latitudes outside -90 to 90 degrees', () => {
      expect(GeolocationUtil.isValidLatitude(91)).toBe(false);
      expect(GeolocationUtil.isValidLatitude(-90.1)).toBe(false);
      expect(GeolocationUtil.validateCoordinates(95, 77)).toBe(false);
    });

    it('rejects longitudes outside -180 to 180 degrees', () => {
      expect(GeolocationUtil.isValidLongitude(181)).toBe(false);
      expect(GeolocationUtil.isValidLongitude(-180.5)).toBe(false);
      expect(GeolocationUtil.validateCoordinates(28, 185)).toBe(false);
    });

    it('rejects NaN, Infinity, and non-number types', () => {
      expect(GeolocationUtil.isValidLatitude(NaN)).toBe(false);
      expect(GeolocationUtil.isValidLatitude(Infinity)).toBe(false);
      expect(GeolocationUtil.isValidLatitude(-Infinity)).toBe(false);
      expect(GeolocationUtil.isValidLatitude('28.6' as any)).toBe(false);
      expect(GeolocationUtil.isValidLongitude(null as any)).toBe(false);
    });

    it('throws ValidationError when calculateDistance is passed invalid coordinates', () => {
      expect(() => GeolocationUtil.calculateDistance(95, 77, 28, 77)).toThrow(ValidationError);
      expect(() => GeolocationUtil.calculateDistance(28, 77, 28, 200)).toThrow(ValidationError);
    });
  });

  describe('3. Geofence Boundary Validation', () => {
    const branchCoords = {
      latitude: 28.6139,
      longitude: 77.209,
      geofenceRadiusMeters: 150,
      maximumAllowedAccuracyMeters: 100,
      locationVerificationEnabled: true,
      locationPolicy: LocationPolicy.STRICT
    };

    it('passes verification when customer is well within branch geofence (e.g. 30m away)', () => {
      // 0.0003 degrees latitude is ~33 meters
      const customerCoords = {
        latitude: 28.6142,
        longitude: 77.209,
        accuracy: 15
      };

      const result = GeolocationUtil.validateGeofence(branchCoords, customerCoords);
      expect(result.isWithinGeofence).toBe(true);
      expect(result.distanceMeters).toBeLessThan(50);
      expect(result.accuracyAccepted).toBe(true);
      expect(result.status).toBe(LocationVerificationStatus.VERIFIED);
    });

    it('throws AppError OUTSIDE_GEOFENCE when customer is outside radius under STRICT policy', () => {
      // 0.005 degrees latitude is ~550 meters away
      const customerCoords = {
        latitude: 28.6189,
        longitude: 77.209,
        accuracy: 10
      };

      expect(() => GeolocationUtil.validateGeofence(branchCoords, customerCoords)).toThrow(
        AppError
      );
      try {
        GeolocationUtil.validateGeofence(branchCoords, customerCoords);
      } catch (err: any) {
        expect(err.errorCode).toBe(ErrorCodes.OUTSIDE_GEOFENCE);
        expect(err.statusCode).toBe(400);
      }
    });

    it('does NOT throw and returns OUTSIDE_GEOFENCE status under LENIENT policy', () => {
      const lenientBranch = {
        ...branchCoords,
        locationPolicy: LocationPolicy.LENIENT
      };

      const customerCoords = {
        latitude: 28.6189,
        longitude: 77.209,
        accuracy: 10
      };

      const result = GeolocationUtil.validateGeofence(lenientBranch, customerCoords);
      expect(result.isWithinGeofence).toBe(false);
      expect(result.status).toBe(LocationVerificationStatus.OUTSIDE_GEOFENCE);
      expect(result.distanceMeters).toBeGreaterThan(150);
    });

    it('throws AppError LOCATION_ACCURACY_TOO_LOW when GPS accuracy is worse than threshold', () => {
      const customerCoords = {
        latitude: 28.614,
        longitude: 77.209,
        accuracy: 250 // Max allowed is 100
      };

      expect(() => GeolocationUtil.validateGeofence(branchCoords, customerCoords)).toThrow(
        AppError
      );
      try {
        GeolocationUtil.validateGeofence(branchCoords, customerCoords);
      } catch (err: any) {
        expect(err.errorCode).toBe(ErrorCodes.LOCATION_ACCURACY_TOO_LOW);
        expect(err.statusCode).toBe(400);
      }
    });

    it('skips verification when locationVerificationEnabled is false', () => {
      const disabledBranch = {
        ...branchCoords,
        locationVerificationEnabled: false
      };

      const customerCoords = {
        latitude: 35.0, // Far away
        longitude: 139.0,
        accuracy: 500
      };

      const result = GeolocationUtil.validateGeofence(disabledBranch, customerCoords);
      expect(result.isWithinGeofence).toBe(true);
      expect(result.status).toBe(LocationVerificationStatus.VERIFICATION_DISABLED);
    });

    it('returns SKIPPED status if branch coordinates are not yet configured', () => {
      const unconfiguredBranch = {
        geofenceRadiusMeters: 150,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true,
        locationPolicy: LocationPolicy.STRICT
      };

      const customerCoords = {
        latitude: 28.614,
        longitude: 77.209,
        accuracy: 20
      };

      const result = GeolocationUtil.validateGeofence(unconfiguredBranch, customerCoords);
      expect(result.isWithinGeofence).toBe(true);
      expect(result.status).toBe(LocationVerificationStatus.SKIPPED);
    });
  });

  describe('4. QR Token Hashing & Determinism', () => {
    it('generates consistent SHA-256 token hashes', () => {
      const rawToken = '4c1f96e469e38d9d20c57c505886d34bf6150efbbcb585ba805072049e7b23aa';
      const hash1 = AttendanceQrService.hashToken(rawToken);
      const hash2 = AttendanceQrService.hashToken(rawToken);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
      expect(hash1).not.toBe(rawToken);
    });

    it('trims leading/trailing whitespace before hashing', () => {
      const rawToken = '4c1f96e469e38d9d20c57c505886d34bf6150efbbcb585ba805072049e7b23aa';
      const hash1 = AttendanceQrService.hashToken(rawToken);
      const hash2 = AttendanceQrService.hashToken(`  ${rawToken}  \n`);

      expect(hash1).toBe(hash2);
    });
  });
});

