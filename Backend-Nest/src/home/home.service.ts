import { Injectable } from '@nestjs/common';
import { EventsService } from '../events/events.service';
import { DeezerService } from '../music/deezer.service';
import { PlaylistsService } from '../playlists/playlists.service';
import { User } from '../users/user.entity';

@Injectable()
export class HomeService {
  constructor(
    private readonly playlists: PlaylistsService,
    private readonly deezer: DeezerService,
    private readonly events: EventsService,
  ) {}

  async getHome(user: User) {
    const [userPlaylists, recommendedSongs, popularSongs, popularArtists, events] = await Promise.all([
      this.playlists.myPlaylists(user).catch(() => ({ playlists: [], count: 0 })),
      this.deezer.relatedForGenres(user.genres, 5).catch(() => ({ results: [] })),
      this.deezer.randomSongs(5).catch(() => ({ results: [] })),
      this.deezer.popularArtists(5).catch(() => ({ results: [] })),
      this.events.list().catch(() => []),
    ]);

    return {
      userPlaylists: { results: userPlaylists.playlists },
      recommendedSongs: recommendedSongs.results ?? [],
      // No "recently played" tracking exists yet - random stands in until it does.
      recentlyListened: popularSongs.results ?? [],
      popularSongs: popularSongs.results ?? [],
      popularArtists: popularArtists.results ?? [],
      events: events.slice(0, 3),
      notifications: {
        eventNotifications: Object.values(user.eventNotifications ?? {}),
        playlistNotifications: Object.values(user.playlistNotifications ?? {}),
      },
    };
  }
}
