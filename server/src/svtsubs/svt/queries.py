LISTABLE_FRAGMENT = """
fragment Listable on Listable {
  __typename
  svtId
  name
  slug
  videoSvtId
  shortDescription
  longDescription
  image { id changed }
  restrictions { drmCopyProtection }
  urls { svtplay }
  ... on Playable { duration productionYear }
  ... on Episode {
    number positionInSeason validFrom parent { name svtId urls { svtplay } }
    endCreditStart intro { startSeconds endSeconds }
  }
  ... on TvSeries { numberOfActiveEpisodes nextEpisodeAvailable }
  ... on TvShow { numberOfActiveEpisodes nextEpisodeAvailable }
  ... on KidsTvShow { numberOfActiveEpisodes nextEpisodeAvailable }
}
"""

START = """
query Start {
  startForSvtPlay {
    selections { name items { item { ...Listable } } }
  }
}
""" + LISTABLE_FRAGMENT

CATEGORIES = """
query Categories {
  mainCategories { categories { id heading image { id changed } } }
}
"""

CATEGORY_PAGE = """
query CategoryPage($id: String!) {
  categoryPage(id: $id) {
    heading
    tabs { name selections { name items { item { ...Listable } } } }
  }
}
""" + LISTABLE_FRAGMENT

SEARCH = """
query Search($query: String!) {
  searchPage(query: $query, maxHits: 50) {
    flat { hits { teaser { item { ...Listable } } } }
  }
}
""" + LISTABLE_FRAGMENT

DETAILS = """
query Details($path: String!) {
  detailsPageByPath(path: $path) {
    item {
      ...Listable
      ... on Content {
        longDescription
        genres { name type }
        seasons { name number episodes { ...Listable } }
        episodes { ...Listable }
      }
    }
  }
}
""" + LISTABLE_FRAGMENT
