
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  BadGatewayException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import Redis from 'ioredis';

const CACHE_TTL_SECONDS = 3600;

@Injectable()
export class DeezerService implements OnModuleDestroy {
  private get baseUrl(): string {
    return this.config.getOrThrow<string>('DEEZER_API_URL');
    }
  private readonly logger = new Logger(DeezerService.name);
  private readonly redis: Redis;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {
    this.redis = new Redis(
      this.config.getOrThrow<string>('REDIS_URL'),
      { enableOfflineQueue: false },
    );

    this.redis.on('error', (err) =>
      this.logger.warn(
        `Redis unavailable, falling back to Deezer: ${err.message}`,
      ),
    );
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  // ==========================
  // HTTP REQUEST & CACHE
  // ==========================

  private async get(
    path: string,
    params: Record<string, unknown> = {},
    cache = true,
  ): Promise<any> {
    const cacheKey = cache
      ? `deezer:${path}:${JSON.stringify(params)}`
      : null;

    if (cacheKey) {
      const cached = await this.redis
        .get(cacheKey)
        .catch(() => null);

      if (cached) {
        try {
          return JSON.parse(cached);
        } catch {
          this.logger.warn('Invalid cached Deezer response');
        }
      }
    }

    let data: any;

    try {
      ({ data } = await firstValueFrom(
        this.http.get(`${this.baseUrl}${path}`, {
          params,
          timeout: 10000,
        }),
      ));
    } catch (error) {
      this.logger.error(`Deezer request failed: ${path}`);
      throw new BadGatewayException('Deezer API unavailable');
    }

    // Deezer may return errors inside HTTP 200 responses.
    if (data?.error) {
      // Deezer error 800: Data not found.
      if (data.error.code === 800) {
        return null;
      }

      this.logger.error(
        `Deezer error: ${path + "-------" + params}, ${JSON.stringify(data.error)}`,
      );

      throw new BadGatewayException('Deezer API error');
    }

    if (cacheKey && data) {
      const hasResults = Array.isArray(data.data)
        ? data.data.length > 0
        : Boolean(data.id);

      if (hasResults) {
        this.redis
          .set(
            cacheKey,
            JSON.stringify(data),
            'EX',
            CACHE_TTL_SECONDS,
          )
          .catch(() => {});
      }
    }

    return data;
  }

  // ==========================
  // RESPONSE NORMALIZATION
  // ==========================

  private normalizeTrack(track: any) {
    return {
      id: String(track.id),
      name: track.title,
      duration: track.duration,
      artist_id: String(track.artist?.id ?? ''),
      artist_name: track.artist?.name ?? '',
      album_id: String(track.album?.id ?? ''),
      album_name: track.album?.title ?? '',
      album_image: track.album?.cover_medium ?? '',
      image: track.album?.cover_medium ?? '',
      audio: track.preview ?? '',
      shareurl: track.link ?? '',
      position: track.track_position ?? 0,

      // Deezer-specific fields
      provider: 'deezer',
      rank: track.rank ?? 0,
      preview_duration: track.preview ? 30 : 0,
    };
  }

  private normalizeArtist(artist: any) {
    return {
      id: String(artist.id),
      name: artist.name,
      image: artist.picture_medium ?? '',
      shareurl: artist.link ?? '',
      provider: 'deezer',
      nb_fan: artist.nb_fan ?? 0,
      nb_album: artist.nb_album ?? 0,
    };
  }

  private wrapResults<T>(results: T[]) {
    return {
      headers: {
        status: 'success',
        code: 0,
        error_message: '',
        results_count: results.length,
      },
      results,
    };
  }

  private shuffle<T>(items: T[]): T[] {
    const result = [...items];

    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }

    return result;
  }

  private safeLimit(limit: number, fallback = 10) {
    return Number.isFinite(limit)
      ? Math.min(100, Math.max(1, Math.floor(limit)))
      : fallback;
  }

  // ==========================
  // TRACKS
  // ==========================

  async randomSongs(limit = 10) {
    limit = this.safeLimit(limit);

    const response = await this.get('/chart/0/tracks', {
      limit: 100,
    });

    const tracks = this.shuffle<any>(
      response?.data ?? [],
    )
      .slice(0, limit)
      .map((track) => this.normalizeTrack(track));

    return this.wrapResults(tracks);
  }

  async trackDetail(trackId: string | number) {
    const id = String(trackId).trim();

    if (!/^\d+$/.test(id)) {
        this.logger.warn(`Invalid Deezer track ID: ${id}`);
        return this.wrapResults([]);
    }

    const response = await this.get(`/track/${id}`);

    return this.wrapResults(
        response?.id
        ? [this.normalizeTrack(response)]
        : [],
    );
  }

  async trackSearch(query: string) {
    const response = await this.get('/search/track', {
      q: query,
      limit: 10,
    });

    return this.wrapResults(
      (response?.data ?? []).map((track: any) =>
        this.normalizeTrack(track),
      ),
    );
  }

  async tracksByIds(trackIds: string[]) {
    if (!trackIds.length) {
      return this.wrapResults([]);
    }

    const tracks: any[] = [];
    const batchSize = 5;

    // Avoid sending too many concurrent requests.
    for (let i = 0; i < trackIds.length; i += batchSize) {
      const batch = trackIds.slice(i, i + batchSize);

      const responses = await Promise.all(
        batch.map((id) => this.trackDetail(id)),
      );

      for (const response of responses) {
        if (response.results.length) {
          tracks.push(response.results[0]);
        }
      }
    }

    return this.wrapResults(tracks);
  }

  // ==========================
  // GENRES
  // ==========================

  async relatedForGenres(genres: string[], limit = 10) {
    limit = this.safeLimit(limit);

    const selectedGenres = genres.length
      ? genres
      : ['rock'];

    const response = await this.get('/genre');

    const availableGenres: any[] = response?.data ?? [];

    const matchedGenres = availableGenres.filter((genre) =>
      selectedGenres.some(
        (name) =>
          name.trim().toLowerCase() ===
          genre.name.toLowerCase(),
      ),
    );

    if (!matchedGenres.length) {
      return this.randomSongs(limit);
    }

    const tracks = new Map<string, any>();

    for (const genre of matchedGenres) {
      const artists = await this.get(
        `/genre/${genre.id}/artists`,
        { limit: 10 },
      );

      const selectedArtists = this.shuffle<any>(
        artists?.data ?? [],
      ).slice(0, 3);

      const artistTracks = await Promise.all(
        selectedArtists.map((artist) =>
          this.tracksByArtistId(
            String(artist.id),
            limit,
          ),
        ),
      );

      for (const response of artistTracks) {
        for (const track of response.results as any[]) {
          tracks.set(track.id, track);
        }
      }
    }

    return this.wrapResults(
      this.shuffle([...tracks.values()]).slice(0, limit),
    );
  }

  // ==========================
  // ARTISTS
  // ==========================

  async popularArtists(limit = 10) {
    const response = await this.get('/chart/0/artists', {
      limit: this.safeLimit(limit),
    });

    return this.wrapResults(
      (response?.data ?? []).map((artist: any) =>
        this.normalizeArtist(artist),
      ),
    );
  }

  async artistSearch(query: string) {
    const response = await this.get('/search/artist', {
      q: query,
      limit: 25,
    });

    return this.wrapResults(
      (response?.data ?? []).map((artist: any) =>
        this.normalizeArtist(artist),
      ),
    );
  }

  async artistById(id: string) {
    const response = await this.get(
      `/artist/${encodeURIComponent(id)}`,
    );

    return this.wrapResults(
      response?.id
        ? [this.normalizeArtist(response)]
        : [],
    );
  }

  async tracksByArtistId(artistId: string, limit = 50) {
    const response = await this.get(
      `/artist/${encodeURIComponent(artistId)}/top`,
      { limit: this.safeLimit(limit, 50) },
    );

    return this.wrapResults(
      (response?.data ?? []).map((track: any) =>
        this.normalizeTrack(track),
      ),
    );
  }
}
