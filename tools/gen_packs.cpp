#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <queue>
#include <random>
#include <set>
#include <sstream>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace std;

static const int DR[4] = {-1, 1, 0, 0};
static const int DC[4] = {0, 0, -1, 1};
static const char DCH[4] = {'U', 'D', 'L', 'R'};

struct BookSpec {
    int id;
    string slug;
    string name;
    string subtitle;
    int w;
    vector<int> color_counts;
    int min_blocks;
    int max_blocks;
    int max_inert;
    vector<int> opt_wave;
    int search_trials;
    int bfs_state_cap;
};

struct Candidate {
    int w = 0;
    int n_pawns = 0;
    int n_colors = 0;
    uint32_t wall_mask = 0;
    vector<int> walls;
    array<int, 5> colors{};
    array<int, 5> start_pos{};
    array<int, 5> goal_pos{};
    vector<pair<int, int>> groups;

    int opt = 0;
    string solution_str;
    int n_opt_paths = 0;
    int first_opt_moves = 0;
    double avg_opt_branch = 0.0;
    int shear_steps = 0;
    int edge_shear = 0;
    int wall_shear = 0;
    int pawn_shear = 0;
    int min_detour_steps = 0;
    int min_manh_spike = 0;
    int must_unpark = 0;
    int greedy_solved = 0;
    int brake_blocks = 0;
    int barrier_blocks = 0;
    int inert_blocks = 0;
    int red_herring_blocks = 0;
    int start_on_goal = 0;
    int start_on_wrong = 0;
    bool sculptural_start = false;
    double score = -1e9;
    uint64_t canon_hash = 0;
    uint64_t wall_hash = 0;
};

static inline uint32_t pack_state(const array<int, 5>& pos, int n, const vector<pair<int, int>>& groups) {
    array<int, 5> tmp = pos;
    for (auto [l, r] : groups) {
        if (r - l > 1) sort(tmp.begin() + l, tmp.begin() + r);
    }
    uint32_t s = 0;
    for (int i = 0; i < n; ++i) s |= (uint32_t(tmp[i]) << (5 * i));
    return s;
}

static inline void unpack_state(uint32_t s, int n, array<int, 5>& pos) {
    for (int i = 0; i < n; ++i) pos[i] = int((s >> (5 * i)) & 31u);
}

struct StepInfo {
    uint32_t next_state;
    int moved_count;
    int blocked_count;
    int edge_blocked;
    int wall_blocked;
    int pawn_blocked;
    uint32_t bumped_wall_mask;
};

static inline StepInfo do_step(int w, int n_pawns, const vector<pair<int, int>>& groups,
                               uint32_t wall_mask, uint32_t s, int dir) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int dr = DR[dir], dc = DC[dir];

    array<int, 5> order;
    for (int i = 0; i < n_pawns; ++i) order[i] = i;
    sort(order.begin(), order.begin() + n_pawns, [&](int a, int b) {
        return ((pos[a] / w) * dr + (pos[a] % w) * dc) >
               ((pos[b] / w) * dr + (pos[b] % w) * dc);
    });

    uint32_t occ = 0;
    array<int, 5> npos{};
    StepInfo info{0, 0, 0, 0, 0, 0, 0};
    for (int k = 0; k < n_pawns; ++k) {
        int i = order[k];
        int r = pos[i] / w, c = pos[i] % w;
        int nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= w || nc < 0 || nc >= w) {
            npos[i] = pos[i];
            occ |= (1u << pos[i]);
            info.blocked_count++;
            info.edge_blocked++;
        } else {
            int np = nr * w + nc;
            if (wall_mask & (1u << np)) {
                npos[i] = pos[i];
                occ |= (1u << pos[i]);
                info.blocked_count++;
                info.wall_blocked++;
                info.bumped_wall_mask |= (1u << np);
            } else if (occ & (1u << np)) {
                npos[i] = pos[i];
                occ |= (1u << pos[i]);
                info.blocked_count++;
                info.pawn_blocked++;
            } else {
                npos[i] = np;
                occ |= (1u << np);
                info.moved_count++;
            }
        }
    }
    info.next_state = pack_state(npos, n_pawns, groups);
    return info;
}

static bool is_open_connected(int w, uint32_t wall_mask) {
    int total_open = 0, start = -1;
    for (int i = 0; i < w * w; ++i) {
        if (!(wall_mask & (1u << i))) {
            total_open++;
            if (start == -1) start = i;
        }
    }
    if (start == -1) return false;
    uint32_t vis = (1u << start);
    queue<int> q;
    q.push(start);
    int cnt = 1;
    while (!q.empty()) {
        int u = q.front(); q.pop();
        int r = u / w, c = u % w;
        for (int d = 0; d < 4; ++d) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                int v = nr * w + nc;
                if (!(wall_mask & (1u << v)) && !(vis & (1u << v))) {
                    vis |= (1u << v);
                    cnt++;
                    q.push(v);
                }
            }
        }
    }
    return cnt == total_open;
}

static bool is_clean_wall_layout(int w, uint32_t wall_mask) {
    if (!is_open_connected(w, wall_mask)) return false;
    int deg1 = 0;
    for (int i = 0; i < w * w; ++i) {
        if (wall_mask & (1u << i)) continue;
        int r = i / w, c = i % w, deg = 0;
        for (int d = 0; d < 4; ++d) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < w && nc >= 0 && nc < w && !(wall_mask & (1u << (nr * w + nc)))) deg++;
        }
        if (deg <= 1) deg1++;
    }
    return deg1 <= 2;
}

// Precompute all-pairs shortest grid distance on open cells for a wall_mask (admissible single-pawn lower bound!)
struct GridDist {
    int d[25][25];
    void init(int w, uint32_t wall_mask) {
        int n = w * w;
        for (int i = 0; i < n; ++i)
            for (int j = 0; j < n; ++j) d[i][j] = 99;
        for (int s = 0; s < n; ++s) {
            if (wall_mask & (1u << s)) continue;
            d[s][s] = 0;
            int q[25], qh = 0, qt = 0;
            q[qt++] = s;
            while (qh < qt) {
                int u = q[qh++];
                int r = u / w, c = u % w;
                for (int dir = 0; dir < 4; ++dir) {
                    int nr = r + DR[dir], nc = c + DC[dir];
                    if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                        int v = nr * w + nc;
                        if (!(wall_mask & (1u << v)) && d[s][v] == 99) {
                            d[s][v] = d[s][u] + 1;
                            q[qt++] = v;
                        }
                    }
                }
            }
        }
    }
};

// Admissible lower bound on remaining moves to reach goal_pos:
// Every pawn must move at least its grid distance to its nearest matching-color goal,
// AND every goal must be reached by at least one matching-color pawn!
static inline int admissible_h(int n_pawns, const vector<pair<int, int>>& groups,
                               const array<int, 5>& goal_pos, const GridDist& gd, uint32_t s) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int h = 0;
    for (auto [l, r] : groups) {
        if (r - l == 1) {
            int dd = gd.d[pos[l]][goal_pos[l]];
            if (dd > h) h = dd;
        } else {
            // For each pawn, min dist to any goal in group
            for (int i = l; i < r; ++i) {
                int best = 99;
                for (int j = l; j < r; ++j) {
                    int dd = gd.d[pos[i]][goal_pos[j]];
                    if (dd < best) best = dd;
                }
                if (best > h) h = best;
            }
            // For each goal, min dist from any pawn in group
            for (int j = l; j < r; ++j) {
                int best = 99;
                for (int i = l; i < r; ++i) {
                    int dd = gd.d[pos[i]][goal_pos[j]];
                    if (dd < best) best = dd;
                }
                if (best > h) h = best;
            }
        }
    }
    return h;
}

// Fast exact A* returning optimal distance <= max_depth (or -1 if > max_depth or node cap hit).
// If `out_dist` is non-null, populates dist map for all states with g + h <= opt so we can build the exact optimal DAG!
static int astar_solve(int w, int n_pawns, const vector<pair<int, int>>& groups,
                       uint32_t wall_mask, uint32_t start, const array<int, 5>& goal_pos,
                       uint32_t goal, int max_depth, int max_nodes,
                       unordered_map<uint32_t, int>* out_dist = nullptr) {
    if (start == goal) {
        if (out_dist) (*out_dist)[start] = 0;
        return 0;
    }
    GridDist gd;
    gd.init(w, wall_mask);
    int h0 = admissible_h(n_pawns, groups, goal_pos, gd, start);
    if (h0 > max_depth) return -1;

    // Bucketed A* (f in [0..max_depth]) — O(1) push/pop, zero heap overhead!
    vector<vector<uint32_t>> buckets(max_depth + 1);
    unordered_map<uint32_t, int> gdist;
    gdist.reserve(min(max_nodes, 8192));
    gdist[start] = 0;
    buckets[h0].push_back(start);

    int opt = -1;
    int expanded = 0;
    for (int f = h0; f <= max_depth; ++f) {
        if (opt != -1 && f > opt) break;
        size_t idx = 0;
        while (idx < buckets[f].size()) {
            uint32_t u = buckets[f][idx++];
            int g = gdist[u];
            if (g + admissible_h(n_pawns, groups, goal_pos, gd, u) > f) continue;
            if (u == goal) {
                opt = g;
                if (!out_dist) return opt;
                continue;
            }
            if (++expanded > max_nodes) return -1;
            if (opt != -1 && g >= opt) continue;
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, groups, wall_mask, u, dir).next_state;
                if (v == u) continue;
                int ng = g + 1;
                if (opt != -1 && ng > opt) continue;
                int nf = ng + admissible_h(n_pawns, groups, goal_pos, gd, v);
                if (nf > max_depth || (opt != -1 && nf > opt)) continue;
                auto it = gdist.find(v);
                if (it == gdist.end() || ng < it->second) {
                    gdist[v] = ng;
                    buckets[nf].push_back(v);
                }
            }
        }
    }
    if (opt != -1 && out_dist) {
        *out_dist = std::move(gdist);
    }
    return opt;
}

static int min_manhattan(int w, int n_pawns, const vector<pair<int, int>>& groups,
                         const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int total = 0;
    for (auto [l, r] : groups) {
        int k = r - l;
        if (k == 1) {
            total += abs(pos[l] / w - goal_pos[l] / w) + abs(pos[l] % w - goal_pos[l] % w);
        } else {
            array<int, 5> perm;
            for (int i = 0; i < k; ++i) perm[i] = i;
            int best = 1e9;
            do {
                int sum = 0;
                for (int i = 0; i < k; ++i) {
                    int p = pos[l + i];
                    int g = goal_pos[l + perm[i]];
                    sum += abs(p / w - g / w) + abs(p % w - g % w);
                }
                if (sum < best) best = sum;
            } while (next_permutation(perm.begin(), perm.begin() + k));
            total += best;
        }
    }
    return total;
}

static int count_on_matching_goal(int n_pawns, const vector<pair<int, int>>& groups,
                                  const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    int cnt = 0;
    for (auto [l, r] : groups) {
        uint32_t gmask = 0;
        for (int i = l; i < r; ++i) gmask |= (1u << goal_pos[i]);
        for (int i = l; i < r; ++i) if (gmask & (1u << pos[i])) cnt++;
    }
    return cnt;
}

static int count_on_wrong_goal(int n_pawns, const vector<pair<int, int>>& groups,
                               const array<int, 5>& goal_pos, uint32_t s) {
    array<int, 5> pos;
    unpack_state(s, n_pawns, pos);
    uint32_t all_g = 0;
    for (int i = 0; i < n_pawns; ++i) all_g |= (1u << goal_pos[i]);
    int cnt = 0;
    for (auto [l, r] : groups) {
        uint32_t gmask = 0;
        for (int i = l; i < r; ++i) gmask |= (1u << goal_pos[i]);
        uint32_t wmask = all_g & ~gmask;
        for (int i = l; i < r; ++i) if (wmask & (1u << pos[i])) cnt++;
    }
    return cnt;
}

static uint64_t hash_bytes(const vector<uint8_t>& v) {
    uint64_t h = 14695981039346656037ULL;
    for (uint8_t b : v) {
        h ^= b;
        h *= 1099511628211ULL;
    }
    return h;
}

static inline int xform_pos(int p, int w, int t) {
    int r = p / w, c = p % w;
    if (t & 1) c = w - 1 - c;
    if (t & 2) r = w - 1 - r;
    if (t & 4) swap(r, c);
    return r * w + c;
}

static uint64_t canonical_wall_hash(int w, const vector<int>& walls) {
    vector<uint8_t> best;
    for (int t = 0; t < 8; ++t) {
        vector<uint8_t> cur;
        cur.push_back(uint8_t(w));
        vector<uint8_t> tw;
        for (int p : walls) tw.push_back(uint8_t(xform_pos(p, w, t)));
        sort(tw.begin(), tw.end());
        cur.insert(cur.end(), tw.begin(), tw.end());
        if (best.empty() || cur < best) best = std::move(cur);
    }
    return hash_bytes(best);
}

static uint64_t canonical_board_hash(const Candidate& cand) {
    vector<uint8_t> best;
    for (int t = 0; t < 8; ++t) {
        vector<uint8_t> tw;
        for (int p : cand.walls) tw.push_back(uint8_t(xform_pos(p, cand.w, t)));
        sort(tw.begin(), tw.end());

        vector<pair<int, int>> sp, gp;
        for (int i = 0; i < cand.n_pawns; ++i) {
            sp.push_back({xform_pos(cand.start_pos[i], cand.w, t), cand.colors[i]});
            gp.push_back({xform_pos(cand.goal_pos[i], cand.w, t), cand.colors[i]});
        }
        sort(sp.begin(), sp.end());
        sort(gp.begin(), gp.end());
        array<int, 5> cmap;
        cmap.fill(-1);
        int nxt_c = 0;
        for (auto& [pos, col] : sp) {
            if (cmap[col] == -1) cmap[col] = nxt_c++;
            col = cmap[col];
        }
        for (auto& [pos, col] : gp) col = cmap[col];
        sort(gp.begin(), gp.end());

        vector<uint8_t> cur;
        cur.push_back(uint8_t(cand.w));
        cur.push_back(uint8_t(tw.size()));
        cur.insert(cur.end(), tw.begin(), tw.end());
        for (auto [pos, col] : sp) { cur.push_back(uint8_t(pos)); cur.push_back(uint8_t(col)); }
        for (auto [pos, col] : gp) { cur.push_back(uint8_t(pos)); cur.push_back(uint8_t(col)); }
        if (best.empty() || cur < best) best = std::move(cur);
    }
    return hash_bytes(best);
}

// Evaluate candidate given an exact dist_from_start map covering all states on all optimal paths!
static bool evaluate_candidate(Candidate& cand,
                               const BookSpec& spec,
                               const unordered_map<uint32_t, int>& dist_from_start,
                               uint32_t start,
                               uint32_t goal,
                               bool full_graph_available,
                               const vector<uint32_t>& all_nodes) {
    int opt = cand.opt;
    int w = cand.w;
    int n_pawns = cand.n_pawns;

    vector<vector<uint32_t>> layers(opt + 1);
    for (auto& [u, d] : dist_from_start) {
        if (d <= opt) layers[d].push_back(u);
    }

    // 1. Optimal DAG reverse ways from goal
    unordered_map<uint32_t, int> ways_to_goal;
    ways_to_goal[goal] = 1;
    for (int d = opt - 1; d >= 0; --d) {
        for (uint32_t u : layers[d]) {
            int sum = 0;
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                auto it = ways_to_goal.find(v);
                if (it != ways_to_goal.end()) {
                    auto dit = dist_from_start.find(v);
                    if (dit != dist_from_start.end() && dit->second == d + 1) {
                        sum = min(1000, sum + it->second);
                    }
                }
            }
            if (sum > 0) ways_to_goal[u] = sum;
        }
    }
    cand.n_opt_paths = ways_to_goal[start];
    if (cand.n_opt_paths <= 0) return false;
    if (opt >= 5 && cand.n_opt_paths > 2) return false;
    if (opt <= 4 && cand.n_opt_paths > 4) return false;

    cand.first_opt_moves = 0;
    for (int dir = 0; dir < 4; ++dir) {
        uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, start, dir).next_state;
        auto dit = dist_from_start.find(v);
        if (ways_to_goal.count(v) && dit != dist_from_start.end() && dit->second == 1) {
            cand.first_opt_moves++;
        }
    }
    if (opt >= 6 && cand.first_opt_moves > 2) return false;

    int dag_nodes = 0, dag_edges = 0;
    for (int d = 0; d < opt; ++d) {
        for (uint32_t u : layers[d]) {
            if (!ways_to_goal.count(u)) continue;
            dag_nodes++;
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                auto dit = dist_from_start.find(v);
                if (ways_to_goal.count(v) && dit != dist_from_start.end() && dit->second == d + 1) {
                    dag_edges++;
                }
            }
        }
    }
    cand.avg_opt_branch = dag_nodes ? double(dag_edges) / dag_nodes : 1.0;
    if (opt >= 6 && cand.avg_opt_branch > 1.25) return false;

    // 2. DP over optimal DAG
    int init_manh = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, start);
    cand.start_on_goal = count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, start);
    cand.start_on_wrong = count_on_wrong_goal(n_pawns, cand.groups, cand.goal_pos, start);

    unordered_map<uint32_t, int> dp_detour, dp_spike, dp_unpark;
    dp_detour[start] = 0;
    dp_spike[start] = 0;
    dp_unpark[start] = 0;

    for (int d = 0; d < opt; ++d) {
        for (uint32_t u : layers[d]) {
            if (!ways_to_goal.count(u)) continue;
            int mu = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, u);
            int gu = count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, u);
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                auto dit = dist_from_start.find(v);
                if (!ways_to_goal.count(v) || dit == dist_from_start.end() || dit->second != d + 1) continue;
                int mv = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, v);
                int gv = count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, v);
                int nd = dp_detour[u] + (mv > mu ? 1 : 0);
                int ns = max(dp_spike[u], mv - init_manh);
                int nu = dp_unpark[u] | (gv < gu ? 1 : 0);
                if (!dp_detour.count(v) || nd < dp_detour[v]) dp_detour[v] = nd;
                if (!dp_spike.count(v) || ns < dp_spike[v]) dp_spike[v] = ns;
                if (!dp_unpark.count(v) || nu < dp_unpark[v]) dp_unpark[v] = nu;
            }
        }
    }
    cand.min_detour_steps = dp_detour[goal];
    cand.min_manh_spike = dp_spike[goal];
    cand.must_unpark = dp_unpark[goal];

    // 3. Representative path + shearing + visited cells
    uint32_t cur = start;
    cand.solution_str.clear();
    cand.shear_steps = cand.edge_shear = cand.wall_shear = cand.pawn_shear = 0;
    uint32_t opt_visited_cells = 0;
    vector<uint32_t> rep_path;
    rep_path.push_back(cur);
    {
        array<int, 5> p0;
        unpack_state(cur, n_pawns, p0);
        for (int i = 0; i < n_pawns; ++i) opt_visited_cells |= (1u << p0[i]);
    }
    for (int d = 0; d < opt; ++d) {
        int chosen_dir = -1;
        StepInfo chosen_info{};
        for (int dir = 0; dir < 4; ++dir) {
            auto info = do_step(w, n_pawns, cand.groups, cand.wall_mask, cur, dir);
            auto dit = dist_from_start.find(info.next_state);
            if (ways_to_goal.count(info.next_state) && dit != dist_from_start.end() && dit->second == d + 1) {
                chosen_dir = dir;
                chosen_info = info;
                break;
            }
        }
        if (chosen_dir == -1) return false;
        cand.solution_str.push_back(DCH[chosen_dir]);
        if (chosen_info.moved_count > 0 && chosen_info.blocked_count > 0) {
            cand.shear_steps++;
            if (chosen_info.edge_blocked > 0) cand.edge_shear++;
            if (chosen_info.wall_blocked > 0) cand.wall_shear++;
            if (chosen_info.pawn_blocked > 0) cand.pawn_shear++;
        }
        cur = chosen_info.next_state;
        rep_path.push_back(cur);
        array<int, 5> pk;
        unpack_state(cur, n_pawns, pk);
        for (int i = 0; i < n_pawns; ++i) opt_visited_cells |= (1u << pk[i]);
    }

    double shear_ratio = double(cand.shear_steps) / max(1, opt);
    if (opt >= 4 && shear_ratio < 0.65) return false;

    // 4. Greedy-Manhattan baseline
    cand.greedy_solved = 0;
    uint32_t greedy_bumped_walls = 0;
    {
        uint32_t gs = start;
        unordered_set<uint32_t> gvis;
        gvis.insert(gs);
        for (int step = 1; step <= opt + 4; ++step) {
            int best_sc = 1e9;
            uint32_t best_ns = gs;
            uint32_t best_bump = 0;
            bool found = false;
            for (int dir = 0; dir < 4; ++dir) {
                auto info = do_step(w, n_pawns, cand.groups, cand.wall_mask, gs, dir);
                if (info.next_state == goal) {
                    best_ns = info.next_state;
                    best_bump = info.bumped_wall_mask;
                    found = true;
                    break;
                }
                if (gvis.count(info.next_state)) continue;
                int sc = min_manhattan(w, n_pawns, cand.groups, cand.goal_pos, info.next_state) * 10
                         - count_on_matching_goal(n_pawns, cand.groups, cand.goal_pos, info.next_state);
                if (sc < best_sc) {
                    best_sc = sc;
                    best_ns = info.next_state;
                    best_bump = info.bumped_wall_mask;
                    found = true;
                }
            }
            if (!found) break;
            greedy_bumped_walls |= best_bump;
            gs = best_ns;
            gvis.insert(gs);
            if (gs == goal) {
                cand.greedy_solved = 1;
                break;
            }
        }
    }
    if (opt >= 5 && cand.greedy_solved) return false;

    // 5. Block ablation using fast exact A*!
    cand.brake_blocks = cand.barrier_blocks = cand.inert_blocks = cand.red_herring_blocks = 0;
    for (int bpos : cand.walls) {
        uint32_t mod_mask = cand.wall_mask & ~(1u << bpos);
        // Check if solvable in <= opt moves via fast A*!
        int mod_opt = astar_solve(w, n_pawns, cand.groups, mod_mask, start, cand.goal_pos, goal, opt, 35000);
        if (mod_opt == -1) {
            // Strictly > opt (or unsolvable) => BRAKE wall!
            cand.brake_blocks++;
        } else if (mod_opt < opt) {
            // Strictly < opt => BARRIER wall!
            cand.barrier_blocks++;
        } else {
            cand.inert_blocks++;
            bool near_action = (greedy_bumped_walls & (1u << bpos)) != 0;
            if (!near_action) {
                int br = bpos / w, bc = bpos % w;
                for (int d = 0; d < 4; ++d) {
                    int nr = br + DR[d], nc = bc + DC[d];
                    if (nr >= 0 && nr < w && nc >= 0 && nc < w) {
                        if (opt_visited_cells & (1u << (nr * w + nc))) {
                            near_action = true;
                            break;
                        }
                    }
                }
            }
            if (near_action) cand.red_herring_blocks++;
        }
    }
    if (cand.inert_blocks > spec.max_inert) return false;
    if (cand.inert_blocks > cand.red_herring_blocks) return false;
    if (opt >= 3 && (cand.brake_blocks + cand.barrier_blocks) == 0) return false;
    if (opt >= 7 && (cand.brake_blocks + cand.barrier_blocks) < 2) return false;

    // 6. Dead-end recoverability check
    if (full_graph_available) {
        unordered_map<uint32_t, vector<uint32_t>> rev;
        rev.reserve(all_nodes.size());
        for (uint32_t u : all_nodes) {
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                if (v != u) rev[v].push_back(u);
            }
        }
        unordered_set<uint32_t> can_win;
        can_win.reserve(all_nodes.size());
        queue<uint32_t> rq;
        can_win.insert(goal);
        rq.push(goal);
        while (!rq.empty()) {
            uint32_t v = rq.front(); rq.pop();
            auto it = rev.find(v);
            if (it == rev.end()) continue;
            for (uint32_t u : it->second) {
                if (!can_win.count(u)) {
                    can_win.insert(u);
                    rq.push(u);
                }
            }
        }
        for (int d = 0; d < opt; ++d) {
            uint32_t u = rep_path[d];
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                if (v == u) continue;
                if (!can_win.count(v)) return false;
            }
        }
    } else {
        // Fast A* recoverability check for 1-step deviations along the optimal path
        int checks = min(opt, 6);
        for (int d = 0; d < checks; ++d) {
            uint32_t u = rep_path[d];
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, cand.groups, cand.wall_mask, u, dir).next_state;
                if (v == u) continue;
                auto dit = dist_from_start.find(v);
                if (ways_to_goal.count(v) && dit != dist_from_start.end() && dit->second == d + 1) continue;
                int rd = astar_solve(w, n_pawns, cand.groups, cand.wall_mask, v, cand.goal_pos, goal, opt - d + 4, 15000);
                if (rd == -1) return false;
            }
        }
    }

    // 7. Composite Solve-Feel Quality Score
    double sc = 0.0;
    sc += (cand.n_opt_paths == 1) ? 3.5 : 1.0;
    sc += (cand.first_opt_moves == 1) ? 2.5 : 0.0;
    sc += 3.0 * max(0.0, 2.0 - cand.avg_opt_branch);
    sc += 2.2 * min(cand.min_detour_steps, 5);
    sc += 1.0 * min(cand.min_manh_spike, 4);
    sc += cand.must_unpark ? 2.5 : 0.0;
    sc += (cand.pawn_shear >= 2) ? 3.2 : (cand.pawn_shear == 1 ? 2.2 : 0.0);
    sc += 3.0 * shear_ratio;
    sc += 1.4 * min(cand.brake_blocks, 3);
    sc += 1.2 * min(cand.barrier_blocks, 2);
    sc += 0.8 * min(cand.red_herring_blocks, 2);
    sc += 0.4 * min(4.0, double(opt) / max(1, (int)cand.walls.size()));
    if (cand.sculptural_start) sc += 0.9;
    if (cand.n_colors > 1 && cand.start_on_wrong > 0) sc += 0.8;

    cand.score = sc;
    cand.canon_hash = canonical_board_hash(cand);
    cand.wall_hash = canonical_wall_hash(w, cand.walls);
    return true;
}

static vector<int> make_wave(int min_opt, int max_opt, bool gentle_intro) {
    // 100-level sawtooth pacing wave (10 waves of 10 levels: climb -> breather dip -> higher peak)
    vector<int> res(100);
    for (int i = 0; i < 100; ++i) {
        int wave = i / 10;      // 0..9
        int pos = i % 10;       // 0..9
        double peak = 0.24 + 0.76 * (double(wave) / 9.0);
        double floor_v = max(0.0, peak - 0.34);
        double norm = floor_v + (peak - floor_v) * (double(pos) / 9.0);
        if (wave == 0) norm = 0.24 * (double(pos) / 9.0);
        int v = min_opt + int(round(norm * (max_opt - min_opt)));
        res[i] = max(min_opt, min(max_opt, v));
    }
    if (gentle_intro) {
        res[0] = 2; res[1] = 2; res[2] = 2; res[3] = 3; res[4] = 3;
    }
    return res;
}

static void generate_book(const BookSpec& spec, mt19937& rng,
                          unordered_set<uint64_t>& global_seen_boards,
                          vector<Candidate>& out_levels) {
    int w = spec.w;
    int n_pawns = w;
    int n_cells = w * w;
    array<int, 5> base_colors{};
    vector<pair<int, int>> groups;
    int p_idx = 0;
    for (int c = 0; c < (int)spec.color_counts.size(); ++c) {
        int l = p_idx;
        for (int k = 0; k < spec.color_counts[c]; ++k) base_colors[p_idx++] = c;
        groups.push_back({l, p_idx});
    }

    unordered_map<int, int> needed;
    int max_needed_opt = 0;
    for (int d : spec.opt_wave) {
        needed[d]++;
        max_needed_opt = max(max_needed_opt, d);
    }

    unordered_map<int, vector<Candidate>> pool;
    unordered_set<uint64_t> local_seen;
    int total_eval = 0;

    // Helper to check if all depths have enough pool candidates
    auto pool_target = [&](int d) {
        return max(needed[d] * 6, 16);
    };

    bool use_deep_walk = (w == 5 && spec.color_counts.size() >= 2);

    for (int trial = 0; trial < spec.search_trials; ++trial) {
        bool all_abundant = true;
        int min_unfilled = 99, max_unfilled = 0;
        for (auto& [d, cnt] : needed) {
            if ((int)pool[d].size() < pool_target(d)) {
                all_abundant = false;
                min_unfilled = min(min_unfilled, d);
                max_unfilled = max(max_unfilled, d);
            }
        }
        if (all_abundant) break;

        int nb = spec.min_blocks + int(rng() % (spec.max_blocks - spec.min_blocks + 1));
        vector<int> cells(n_cells);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);
        uint32_t wall_mask = 0;
        vector<int> walls;
        for (int i = 0; i < nb; ++i) {
            wall_mask |= (1u << cells[i]);
            walls.push_back(cells[i]);
        }
        sort(walls.begin(), walls.end());
        if (!is_clean_wall_layout(w, wall_mask)) continue;

        array<int, 5> spos{};
        bool sculptural = false;
        if (rng() % 100 < 30) {
            vector<vector<int>> lines;
            for (int r = 0; r < w; ++r) {
                bool ok = true;
                vector<int> ln;
                for (int c = 0; c < w; ++c) {
                    int pos = r * w + c;
                    if (wall_mask & (1u << pos)) { ok = false; break; }
                    ln.push_back(pos);
                }
                if (ok) lines.push_back(ln);
            }
            for (int c = 0; c < w; ++c) {
                bool ok = true;
                vector<int> ln;
                for (int r = 0; r < w; ++r) {
                    int pos = r * w + c;
                    if (wall_mask & (1u << pos)) { ok = false; break; }
                    ln.push_back(pos);
                }
                if (ok) lines.push_back(ln);
            }
            if (!lines.empty()) {
                auto& ln = lines[rng() % lines.size()];
                shuffle(ln.begin(), ln.end(), rng);
                for (int i = 0; i < n_pawns; ++i) spos[i] = ln[i];
                sculptural = true;
            }
        }
        if (!sculptural) {
            for (int i = 0; i < n_pawns; ++i) spos[i] = cells[nb + i];
        }
        for (auto [l, r] : groups) {
            if (r - l > 1) sort(spos.begin() + l, spos.begin() + r);
        }
        uint32_t start = pack_state(spos, n_pawns, groups);

        // Mode A: For 5x5 multi-color when we need deep targets (or in general), do shearing random walks + fast exact A*!
        if (use_deep_walk && max_unfilled >= 11) {
            // Do 8 shearing walks of varying length up to max_unfilled + 4 to harvest crisp deep goals quickly!
            for (int wi = 0; wi < 8; ++wi) {
                int walk_len = max(min_unfilled, min(max_unfilled + 4, 8 + int(rng() % (max_unfilled - 4))));
                uint32_t cur = start;
                unordered_set<uint32_t> vis;
                vis.insert(cur);
                for (int step = 0; step < walk_len; ++step) {
                    // Prefer shearing moves that visit new states
                    int cands[4], nc = 0, shear_cands[4], nsc = 0;
                    for (int dir = 0; dir < 4; ++dir) {
                        auto info = do_step(w, n_pawns, groups, wall_mask, cur, dir);
                        if (info.next_state != cur && !vis.count(info.next_state)) {
                            cands[nc++] = dir;
                            if (info.moved_count > 0 && info.blocked_count > 0) shear_cands[nsc++] = dir;
                        }
                    }
                    int chosen = -1;
                    if (nsc > 0 && (rng() % 100 < 85)) chosen = shear_cands[rng() % nsc];
                    else if (nc > 0) chosen = cands[rng() % nc];
                    else break;
                    cur = do_step(w, n_pawns, groups, wall_mask, cur, chosen).next_state;
                    vis.insert(cur);
                }
                if (cur == start) continue;
                array<int, 5> gpos{};
                unpack_state(cur, n_pawns, gpos);
                unordered_map<uint32_t, int> astar_dist;
                int exact_opt = astar_solve(w, n_pawns, groups, wall_mask, start, gpos, cur, max_needed_opt, 60000, &astar_dist);
                if (exact_opt < 2 || !needed.count(exact_opt)) continue;
                if ((int)pool[exact_opt].size() >= pool_target(exact_opt)) continue;

                Candidate cand;
                cand.w = w;
                cand.n_pawns = n_pawns;
                cand.n_colors = (int)spec.color_counts.size();
                cand.wall_mask = wall_mask;
                cand.walls = walls;
                cand.colors = base_colors;
                cand.start_pos = spos;
                cand.goal_pos = gpos;
                cand.groups = groups;
                cand.opt = exact_opt;
                cand.sculptural_start = sculptural;

                total_eval++;
                vector<uint32_t> empty_nodes;
                if (evaluate_candidate(cand, spec, astar_dist, start, cur, false, empty_nodes)) {
                    if (!global_seen_boards.count(cand.canon_hash) && !local_seen.count(cand.canon_hash)) {
                        local_seen.insert(cand.canon_hash);
                        pool[exact_opt].push_back(std::move(cand));
                    }
                }
            }
            continue;
        }

        // Mode B: Forward BFS (blazing fast for 3x3, 4x4, and 5x5 1-color!)
        bool want_full = (w == 3) || (w == 4 && spec.color_counts.size() <= 2);
        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, int> ways;
        dist.reserve(min(spec.bfs_state_cap, 16384));
        ways.reserve(min(spec.bfs_state_cap, 16384));
        queue<uint32_t> q;
        dist[start] = 0;
        ways[start] = 1;
        q.push(start);
        vector<uint32_t> all_nodes;
        all_nodes.reserve(min(spec.bfs_state_cap, 16384));
        vector<vector<uint32_t>> layers(max_needed_opt + 1);

        bool completed_full = true;
        while (!q.empty()) {
            uint32_t u = q.front(); q.pop();
            all_nodes.push_back(u);
            int d = dist[u];
            if (d <= max_needed_opt) layers[d].push_back(u);
            if (!want_full && d >= max_needed_opt) continue;
            if ((int)dist.size() >= spec.bfs_state_cap) {
                completed_full = false;
                if (d >= max_needed_opt) continue;
                break;
            }
            for (int dir = 0; dir < 4; ++dir) {
                uint32_t v = do_step(w, n_pawns, groups, wall_mask, u, dir).next_state;
                if (v == u) continue;
                auto it = dist.find(v);
                if (it == dist.end()) {
                    if (!want_full && d + 1 > max_needed_opt) continue;
                    dist[v] = d + 1;
                    ways[v] = ways[u];
                    q.push(v);
                } else if (it->second == d + 1) {
                    ways[v] = min(1000, ways[v] + ways[u]);
                }
            }
        }
        bool full_graph_ok = want_full && completed_full;

        for (int d = max_needed_opt; d >= 2; --d) {
            if (!needed.count(d)) continue;
            if ((int)pool[d].size() >= pool_target(d)) continue;
            if (layers[d].empty()) continue;

            vector<uint32_t> crisp;
            int max_w = (d >= 5) ? 2 : 4;
            for (uint32_t v : layers[d]) {
                if (ways[v] <= max_w) crisp.push_back(v);
            }
            if (crisp.empty()) continue;
            shuffle(crisp.begin(), crisp.end(), rng);
            int tries = min((int)crisp.size(), 4);
            int added = 0;
            for (int k = 0; k < tries && added < 1; ++k) {
                uint32_t g = crisp[k];
                Candidate cand;
                cand.w = w;
                cand.n_pawns = n_pawns;
                cand.n_colors = (int)spec.color_counts.size();
                cand.wall_mask = wall_mask;
                cand.walls = walls;
                cand.colors = base_colors;
                cand.start_pos = spos;
                unpack_state(g, n_pawns, cand.goal_pos);
                cand.groups = groups;
                cand.opt = d;
                cand.sculptural_start = sculptural;

                total_eval++;
                if (evaluate_candidate(cand, spec, dist, start, g, full_graph_ok, all_nodes)) {
                    if (!global_seen_boards.count(cand.canon_hash) && !local_seen.count(cand.canon_hash)) {
                        local_seen.insert(cand.canon_hash);
                        pool[d].push_back(std::move(cand));
                        added++;
                    }
                }
            }
        }
    }

    for (auto& [d, vec] : pool) {
        sort(vec.begin(), vec.end(), [](const Candidate& a, const Candidate& b) {
            return a.score > b.score;
        });
    }

    out_levels.clear();
    unordered_map<uint64_t, int> wall_use_count;
    uint64_t prev_wall = 0;
    int pure_count = 0, rh_count = 0, sculpt_count = 0;

    for (int slot = 0; slot < (int)spec.opt_wave.size(); ++slot) {
        int target_d = spec.opt_wave[slot];
        int actual_d = target_d;
        if (pool[target_d].empty()) {
            for (int delta = 1; delta <= 4; ++delta) {
                if (!pool[target_d - delta].empty()) { actual_d = target_d - delta; break; }
                if (!pool[target_d + delta].empty()) { actual_d = target_d + delta; break; }
            }
        }
        auto& cvec = pool[actual_d];
        int best_i = -1;
        double best_adj = -1e18;
        bool prefer_rh = (rh_count <= pure_count) && (actual_d >= 4);

        for (int i = 0; i < (int)cvec.size(); ++i) {
            const auto& c = cvec[i];
            if (global_seen_boards.count(c.canon_hash)) continue;
            double adj = c.score;
            if (c.wall_hash == prev_wall) adj -= 12.0;
            int wused = wall_use_count[c.wall_hash];
            adj -= (w == 3 ? 2.5 : 8.0) * wused;
            if (prefer_rh && c.inert_blocks > 0) adj += 1.8;
            if (!prefer_rh && c.inert_blocks == 0) adj += 1.8;
            if (c.sculptural_start && sculpt_count >= 25) adj -= 2.5;
            if (adj > best_adj) {
                best_adj = adj;
                best_i = i;
            }
        }
        if (best_i == -1) {
            cerr << "WARNING: Book " << spec.id << " slot " << slot << " (target opt=" << target_d << ") had no candidate!\n";
            continue;
        }
        Candidate chosen = cvec[best_i];
        cvec.erase(cvec.begin() + best_i);
        global_seen_boards.insert(chosen.canon_hash);
        wall_use_count[chosen.wall_hash]++;
        prev_wall = chosen.wall_hash;
        if (chosen.inert_blocks == 0) pure_count++; else rh_count++;
        if (chosen.sculptural_start) sculpt_count++;
        out_levels.push_back(std::move(chosen));
    }

    double avg_opt = 0, avg_blk = 0, avg_inrt = 0, avg_br = 0, avg_shr = 0;
    int uniq = 0, first1 = 0, pwn_s = 0, detr = 0, unpk = 0, grdy = 0;
    int min_o = 99, max_o = 0;
    for (const auto& c : out_levels) {
        avg_opt += c.opt;
        min_o = min(min_o, c.opt);
        max_o = max(max_o, c.opt);
        avg_blk += c.walls.size();
        avg_inrt += c.inert_blocks;
        avg_br += c.avg_opt_branch;
        avg_shr += double(c.shear_steps) / max(1, c.opt);
        if (c.n_opt_paths == 1) uniq++;
        if (c.first_opt_moves == 1) first1++;
        if (c.pawn_shear > 0) pwn_s++;
        if (c.min_detour_steps > 0) detr++;
        if (c.must_unpark) unpk++;
        if (c.greedy_solved) grdy++;
    }
    int n = max(1, (int)out_levels.size());
    cout << "Book " << spec.id << " (" << left << setw(14) << spec.name << right
         << " " << w << "x" << w << " " << spec.color_counts.size() << "c): "
         << n << " lvls | opt=" << min_o << ".." << max_o << " (avg " << fixed << setprecision(1) << avg_opt / n << ")"
         << " | blk=" << setprecision(1) << avg_blk / n << " (inrt=" << avg_inrt / n << ", pure=" << pure_count << "/rh=" << rh_count << ")"
         << " | uniq=" << (100 * uniq / n) << "% 1st=1:" << (100 * first1 / n) << "% br=" << setprecision(2) << avg_br / n
         << " | shr=" << (int)(100 * avg_shr / n) << "% pwnS=" << (100 * pwn_s / n) << "%"
         << " | grdy=" << (100 * grdy / n) << "% detr=" << (100 * detr / n) << "% unpk=" << (100 * unpk / n) << "%"
         << " | uWalls=" << wall_use_count.size() << " | evals=" << total_eval << "\n" << flush;
}

int main(int argc, char** argv) {
    string out_path = (argc > 1) ? argv[1] : "generated_books.json";

    vector<BookSpec> books = {
        {1, "3x3-1c", "3×3 · 1 Color",  "", 3, {3},         1, 3, 1, make_wave(2, 10, true),  6000, 10000},
        {2, "3x3-3c", "3×3 · 3 Colors", "", 3, {1,1,1},     2, 3, 1, make_wave(3, 13, false), 8000, 15000},
        {3, "4x4-1c", "4×4 · 1 Color",  "", 4, {4},         2, 5, 1, make_wave(4, 14, false), 7000, 25000},
        {4, "4x4-2c", "4×4 · 2 Colors", "", 4, {2,2},       3, 5, 1, make_wave(4, 15, false), 7000, 35000},
        {5, "4x4-4c", "4×4 · 4 Colors", "", 4, {1,1,1,1},   3, 5, 1, make_wave(5, 16, false), 6000, 40000},
        {6, "5x5-1c", "5×5 · 1 Color",  "", 5, {5},         3, 6, 2, make_wave(5, 16, false), 4500, 45000},
        {7, "5x5-2c", "5×5 · 2 Colors", "", 5, {3,2},       3, 6, 2, make_wave(5, 16, false), 3600, 50000},
        {8, "5x5-5c", "5×5 · 5 Colors", "", 5, {1,1,1,1,1}, 3, 6, 2, make_wave(6, 18, false), 4000, 60000},
    };

    mt19937 rng(20261221);
    unordered_set<uint64_t> global_seen_boards;
    vector<vector<Candidate>> all_books(books.size());

    for (size_t i = 0; i < books.size(); ++i) {
        generate_book(books[i], rng, global_seen_boards, all_books[i]);
    }

    ofstream out(out_path);
    out << "{\n  \"books\": [\n";
    for (size_t bi = 0; bi < books.size(); ++bi) {
        const auto& b = books[bi];
        const auto& lvls = all_books[bi];
        out << "    {\n";
        out << "      \"id\": " << b.id << ",\n";
        out << "      \"slug\": \"" << b.slug << "\",\n";
        out << "      \"name\": \"" << b.name << "\",\n";
        out << "      \"subtitle\": \"" << b.subtitle << "\",\n";
        out << "      \"size\": " << b.w << ",\n";
        out << "      \"colors\": " << b.color_counts.size() << ",\n";
        out << "      \"levels\": [\n";
        for (size_t li = 0; li < lvls.size(); ++li) {
            const auto& c = lvls[li];
            out << "        {\"id\":" << (li + 1)
                << ",\"size\":" << c.w
                << ",\"opt\":" << c.opt
                << ",\"solution\":\"" << c.solution_str << "\""
                << ",\"walls\":[";
            for (size_t k = 0; k < c.walls.size(); ++k) {
                if (k) out << ",";
                out << c.walls[k];
            }
            out << "],\"pawns\":[";
            for (int k = 0; k < c.n_pawns; ++k) {
                if (k) out << ",";
                out << "[" << c.colors[k] << "," << c.start_pos[k] << "]";
            }
            out << "],\"goals\":[";
            for (int k = 0; k < c.n_pawns; ++k) {
                if (k) out << ",";
                out << "[" << c.colors[k] << "," << c.goal_pos[k] << "]";
            }
            out << "],\"meta\":{\"paths\":" << c.n_opt_paths
                << ",\"detour\":" << c.min_detour_steps
                << ",\"pawnShear\":" << c.pawn_shear
                << ",\"brake\":" << c.brake_blocks
                << ",\"barrier\":" << c.barrier_blocks
                << ",\"inert\":" << c.inert_blocks
                << ",\"unpark\":" << c.must_unpark
                << ",\"score\":" << fixed << setprecision(1) << c.score
                << "}}" << (li + 1 < lvls.size() ? "," : "") << "\n";
        }
        out << "      ]\n";
        out << "    }" << (bi + 1 < books.size() ? "," : "") << "\n";
    }
    out << "  ]\n}\n";
    cout << "\nWrote " << out_path << " (" << global_seen_boards.size() << " unique original puzzles)\n";
    return 0;
}
