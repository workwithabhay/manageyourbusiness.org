import { LocationPolicy, LocationVerificationStatus } from '../enums/attendance.enum';
import { ValidationError, AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

export interface ICoordinates {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
}

export interface IBranchGeofenceConfig {
  latitude?: number;
  longitude?: number;
  geofenceRadiusMeters?: number;
  maximumAllowedAccuracyMeters?: number;
  locationVerificationEnabled?: boolean;
  allowManualOverride?: boolean;
  locationPolicy?: LocationPolicy;
}

export interface IGeofenceValidationResult {
  isWithinGeofence: boolean;
  distanceMeters: number;
  accuracyAccepted: boolean;
  accuracyMeters?: number;
  status: LocationVerificationStatus;
  reason?: string;
}

/**
 * ARCHITECTURAL NOTE ON GEOLOCATION LIMITATIONS:
 * Geolocation data provided by client devices (browsers, mobile OS) serves as an advisory
 * risk-mitigation signal and fraud deterrent rather than tamper-proof cryptographic proof of
 * physical presence. Client-reported coordinates are subject to device limitations, indoor multipath
 * attenuation, battery saving mode degradation, and user-space mock location applications.
 * 
 * Consequently, geofencing is used as a layered risk control combined with short-lived physical QR
 * codes, rather than an infallible guarantee against dedicated adversaries.
 */
export class GeolocationUtil {
  public static readonly EARTH_RADIUS_METERS = 6371000;
  public static readonly DEFAULT_GEOFENCE_RADIUS_METERS = 150;
  public static readonly DEFAULT_MAX_ACCURACY_METERS = 100;

  /**
   * Validates if a latitude is a valid finite number between -90 and 90 degrees.
   */
  public static isValidLatitude(lat: unknown): lat is number {
    return typeof lat === 'number' && Number.isFinite(lat) && !isNaN(lat) && lat >= -90 && lat <= 90;
  }

  /**
   * Validates if a longitude is a valid finite number between -180 and 180 degrees.
   */
  public static isValidLongitude(lon: unknown): lon is number {
    return typeof lon === 'number' && Number.isFinite(lon) && !isNaN(lon) && lon >= -180 && lon <= 180;
  }

  /**
   * Validates both latitude and longitude coordinates.
   */
  public static validateCoordinates(lat: unknown, lon: unknown): boolean {
    return this.isValidLatitude(lat) && this.isValidLongitude(lon);
  }

  /**
   * Calculates the great-circle distance between two points on the Earth's surface
   * using the Haversine formula. Returns distance in integer meters.
   */
  public static calculateDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
  ): number {
    if (!this.validateCoordinates(lat1, lon1) || !this.validateCoordinates(lat2, lon2)) {
      throw new ValidationError(
        'Invalid latitude or longitude coordinates provided.',
        { code: ErrorCodes.INVALID_LOCATION_COORDINATES }
      );
    }

    const toRadians = (deg: number) => (deg * Math.PI) / 180;

    const phi1 = toRadians(lat1);
    const phi2 = toRadians(lat2);
    const deltaPhi = toRadians(lat2 - lat1);
    const deltaLambda = toRadians(lon2 - lon1);

    const a =
      Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
      Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return Math.round(this.EARTH_RADIUS_METERS * c);
  }

  /**
   * Validates a customer's submitted coordinates against a branch's geofence configuration.
   * Throws structured errors under STRICT policy or returns diagnostic verification metadata.
   */
  public static validateGeofence(
    branchConfig: IBranchGeofenceConfig,
    customerCoords: ICoordinates,
    throwOnError: boolean = true
  ): IGeofenceValidationResult {
    const isVerificationEnabled =
      branchConfig.locationVerificationEnabled !== false &&
      branchConfig.locationPolicy !== LocationPolicy.DISABLED;

    if (!isVerificationEnabled) {
      return {
        isWithinGeofence: true,
        distanceMeters: 0,
        accuracyAccepted: true,
        accuracyMeters: customerCoords.accuracy,
        status: LocationVerificationStatus.VERIFICATION_DISABLED,
        reason: 'Location verification is disabled for this branch.'
      };
    }

    // Branch coordinates must be configured
    if (
      branchConfig.latitude === undefined ||
      branchConfig.longitude === undefined ||
      !this.validateCoordinates(branchConfig.latitude, branchConfig.longitude)
    ) {
      // If branch coordinates are not configured yet, skip enforcement safely
      return {
        isWithinGeofence: true,
        distanceMeters: 0,
        accuracyAccepted: true,
        accuracyMeters: customerCoords.accuracy,
        status: LocationVerificationStatus.SKIPPED,
        reason: 'Branch location coordinates have not been configured.'
      };
    }

    // Validate customer coordinates (only required if policy is not LENIENT, or if coordinates were partially supplied)
    if (customerCoords.latitude === undefined || customerCoords.longitude === undefined) {
      if (branchConfig.locationPolicy === LocationPolicy.LENIENT || !throwOnError) {
        return {
          isWithinGeofence: false,
          distanceMeters: -1,
          accuracyAccepted: false,
          accuracyMeters: customerCoords.accuracy,
          status: LocationVerificationStatus.SKIPPED,
          reason: 'Customer location coordinates unavailable or permission denied (lenient policy).'
        };
      }
      throw new AppError(
        400,
        'Location coordinates are required by branch geofence policy.',
        ErrorCodes.INVALID_LOCATION_COORDINATES
      );
    }

    if (!this.validateCoordinates(customerCoords.latitude, customerCoords.longitude)) {
      if (throwOnError) {
        throw new AppError(
          400,
          'Valid latitude and longitude coordinates are required.',
          ErrorCodes.INVALID_LOCATION_COORDINATES
        );
      }
      return {
        isWithinGeofence: false,
        distanceMeters: -1,
        accuracyAccepted: false,
        status: LocationVerificationStatus.OUTSIDE_GEOFENCE,
        reason: 'Invalid coordinates provided.'
      };
    }

    // Check GPS accuracy
    const maxAccuracy = branchConfig.maximumAllowedAccuracyMeters || this.DEFAULT_MAX_ACCURACY_METERS;
    const accuracyAccepted =
      customerCoords.accuracy === undefined ||
      (typeof customerCoords.accuracy === 'number' && customerCoords.accuracy <= maxAccuracy);

    if (!accuracyAccepted && throwOnError && branchConfig.locationPolicy !== LocationPolicy.LENIENT) {
      throw new AppError(
        400,
        `Location accuracy (${customerCoords.accuracy}m) is too low. Maximum allowed accuracy is ${maxAccuracy}m. Please move to an area with clear GPS signal.`,
        ErrorCodes.LOCATION_ACCURACY_TOO_LOW
      );
    }

    // Calculate Haversine distance
    const distanceMeters = this.calculateDistance(
      branchConfig.latitude,
      branchConfig.longitude,
      customerCoords.latitude,
      customerCoords.longitude
    );

    const radiusMeters = branchConfig.geofenceRadiusMeters || this.DEFAULT_GEOFENCE_RADIUS_METERS;
    const isWithinGeofence = distanceMeters <= radiusMeters;

    if (!isWithinGeofence && throwOnError && branchConfig.locationPolicy !== LocationPolicy.LENIENT) {
      throw new AppError(
        400,
        `Your location is ${distanceMeters}m away from the branch, exceeding the allowed geofence of ${radiusMeters}m.`,
        ErrorCodes.OUTSIDE_GEOFENCE
      );
    }

    let status = LocationVerificationStatus.VERIFIED;
    if (!accuracyAccepted) {
      status = LocationVerificationStatus.ACCURACY_TOO_LOW;
    } else if (!isWithinGeofence) {
      status = LocationVerificationStatus.OUTSIDE_GEOFENCE;
    }

    return {
      isWithinGeofence,
      distanceMeters,
      accuracyAccepted,
      accuracyMeters: customerCoords.accuracy,
      status,
      reason: isWithinGeofence
        ? `Location verified within ${distanceMeters}m of branch center.`
        : `Location is ${distanceMeters}m away (outside ${radiusMeters}m geofence).`
    };
  }
}

