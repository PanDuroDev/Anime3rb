export const animeFixture = {
  name: "Fixture Anime",
  url: "https://anime3rb.com/titles/fixture-anime",
  image: "",
  description: "Deterministic anime metadata used by the browser-mode E2E suite.",
  genres: ["Action"],
  episodes: [
    {
      number: 1,
      name: "Episode 1",
      url: "https://anime3rb.com/episode/fixture-anime/1",
    },
    {
      number: 2,
      name: "Episode 2",
      url: "https://anime3rb.com/episode/fixture-anime/2",
    },
  ],
};

const cardFixture = {
  name: animeFixture.name,
  url: animeFixture.url,
  image: "",
};

export const homeFixture = {
  rails: [{ title: "Trending", items: [cardFixture] }],
};

export const searchFixture = [cardFixture];
export const browseFixture = {
  items: [cardFixture],
  sortOptions: [],
  selectedSort: null,
  ascending: null,
};

export const episodeFixture = {
  sources: [
    {
      label: "Fixture 720p",
      res: 720,
      premium: false,
      src: "https://media.invalid/anime3rb-e2e/fixture.mp4",
    },
  ],
  poster: "",
  thumbs: "",
  thumbnail_page: "",
};
